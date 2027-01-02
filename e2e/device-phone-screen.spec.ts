import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, fakeFinds, fakeWaiting, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * A phone's Research screen (spec 094 K3.13, §1, §7, §8 points 6–7) through
 * the fake gateway: on a phone paired with a research that gives the screen's
 * data (`glance`), the start ends on the Research screen and the tree is never
 * asked for (`tree.ged`); Family downloads it with its progress over the dock
 * (Cancel: the screen stays), then the tree; Back returns to the screen, the
 * tree kept (Family again opens it at once). Held sideways the screen has two
 * columns, each scrolled on its own. A tablet is as before: the tree opens at
 * the start, no Research screen. Invented data only (the Pýchavkovi of
 * Mlýnky, the computer Pracovna). `STROM_SHOTS_DIR` set: screenshots go there.
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';

function ged(): string {
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
        '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '1 REFN P0001', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Josef /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1880', '1 REFN P0003', '1 FAMC @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
        '0 TRLR',
    ].join('\n');
}

interface Asked {
    /** Every `tree.ged` asked. */
    trees: number;
    /** Every `glance` asked. */
    glances: number;
}

/** One tree of a research that gives the Research screen's data. `hold`: the next `tree.ged` waits for it. */
function research(gw: FakeGateway, o: { hold?: Promise<void> } = {}): Asked {
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = fakeGlance({ id: PYCH, name: NAME });
    gw.finds = (_tree: string, q: Record<string, string>) => fakeFinds(q.since);
    const asked: Asked = { trees: 0, glances: 0 };
    let hold = o.hold;
    gw.onTunnel = async (req): Promise<TunnelReply | undefined> => {
        if (req.p === 'glance') asked.glances++;
        if (req.p === 'tree.ged') {
            asked.trees++;
            if (hold) {
                const h = hold;
                hold = undefined;
                await h;
            }
            return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
        }
        return undefined;
    };
    return asked;
}

async function seeds(page: Page): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
}

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

const screen = (page: Page) => page.locator('#phone-research');
const loadToast = (page: Page) => page.locator('.toast[data-kind="tree-load"]');
const josef = (page: Page) => page.locator('#tree-container .person-card', { hasText: 'Josef' }).first();

/** Paired on a phone: the Research screen, the start screen gone. */
async function pairedOnScreen(page: Page, gw: FakeGateway): Promise<void> {
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(screen(page)).toBeVisible({ timeout: 15000 });
}

let gw: FakeGateway;
test.beforeEach(async () => {
    gw = await startDeviceGateway();
});
test.afterEach(async () => {
    await gw.close();
});

test.describe('en', () => {
    test.use({ locale: 'en-US' });

    test('a phone: paired, the Research screen, the tree never asked for; its bar Research | Family | (+) | Table | More', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        const asked = research(gw);
        await pairedOnScreen(page, gw);
        // The sections in their order, the research's data read.
        await expect.poll(() => asked.glances, { timeout: 10000 }).toBeGreaterThan(0);
        const titles = screen(page).locator('.phone-sec:not([hidden]) .phone-sec__title');
        await expect(titles).toHaveText(['Now', 'Waiting · 1', 'Finds', 'Directions · in the order of work']);
        await expect(screen(page).locator('.phone-research__more[data-act="overview"]')).toHaveText('Diary and queue');
        await expect(screen(page).locator('.phone-dock__note')).toHaveText('3 people · downloaded when opened');
        // The header names the research's tree, its Connection in the magnifier's place.
        await expect(page.locator('#current-tree-name')).toHaveText(NAME);
        await expect(page.locator('#phone-conn-btn')).toBeVisible();
        await expect(page.locator('#search-open-btn')).toBeHidden();
        // The bar (variant A): Research marked, Descendants gone, (+) hidden with its place kept.
        await expect(page.locator('#bb-view-research')).toBeVisible();
        await expect(page.locator('#bb-view-research')).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('#bb-view-descendants')).toBeHidden();
        await expect(page.locator('#bb-view-family')).not.toHaveClass(/\bactive\b/);
        const fab = await page.locator('#bottom-bar-fab').evaluate((el) => {
            const r = el.getBoundingClientRect();
            return { visibility: getComputedStyle(el).visibility, width: r.width };
        });
        expect(fab).toEqual({ visibility: 'hidden', width: 48 });
        // Nothing of the tree came: never asked.
        await page.waitForTimeout(800);
        expect(asked.trees, 'tree.ged asked').toBe(0);
        expect(gw.tunnelled.filter(r => r.p === 'tree.ged')).toEqual([]);
        // Descendants under More.
        await page.locator('#bb-view-more').click();
        await expect(page.locator('#sheet-descendants')).toBeVisible();
        await shot(page, 'vyzkum-390');
    });

    test('Family: the download with its progress over the dock, then the tree; Back returns to the screen, Family again at once', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        let release!: () => void;
        const asked = research(gw, { hold: new Promise<void>(r => { release = r; }) });
        await pairedOnScreen(page, gw);
        await page.locator('#bb-view-family').click();
        await expect(loadToast(page)).toBeVisible({ timeout: 10000 });
        await expect(loadToast(page).locator('.toast-title')).toHaveText('Loading the tree from the research…');
        // Over the dock, the screen alive under it, Research still the one marked.
        const gap = await page.evaluate(() => {
            const t = document.querySelector('.toast[data-kind="tree-load"]')!.getBoundingClientRect();
            const d = document.getElementById('phone-dock')!.getBoundingClientRect();
            return d.top - t.bottom;
        });
        expect(gap).toBeGreaterThanOrEqual(0);
        await expect(screen(page)).toBeVisible();
        await expect(page.locator('#bb-view-research')).toHaveAttribute('aria-current', 'page');
        await shot(page, 'vyzkum-stahovani-390');
        release();
        await expect(josef(page)).toBeVisible({ timeout: 15000 });
        await expect(screen(page)).toBeHidden();
        await expect(page.locator('#bb-view-research')).not.toHaveAttribute('aria-current', 'page');
        await expect(page.locator('#bb-view-family')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#bottom-bar-fab')).toBeVisible();
        expect(asked.trees).toBe(1);
        // System Back: the screen again, the tree kept.
        await page.goBack();
        await expect(screen(page)).toBeVisible();
        await expect(page.locator('#bb-view-research')).toHaveAttribute('aria-current', 'page');
        await expect(screen(page).locator('.phone-dock__note')).toHaveCount(0);
        // Family again: at once, nothing downloaded again.
        await page.locator('#bb-view-family').click();
        await expect(josef(page)).toBeVisible();
        await expect(screen(page)).toBeHidden();
        expect(asked.trees).toBe(1);
        await expect(loadToast(page)).toHaveCount(0);
        // Research in the bar: back to the screen.
        await page.locator('#bb-view-research').click();
        await expect(screen(page)).toBeVisible();
    });

    test('a research removed on the computer: the screen stays, its tree held here is in the list and opens from another research\'s screen', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        research(gw);
        await pairedOnScreen(page, gw);
        await page.locator('#bb-view-family').click();
        await expect(josef(page)).toBeVisible({ timeout: 15000 });
        await page.locator('#bb-view-research').click();
        await expect(screen(page)).toBeVisible();
        const first = gw.trees[0];
        const other = { id: 'hrotkovi', name: 'Hrotkovi', archive: false };
        gw.saysTrees = true;
        const ask = () => page.evaluate((id) => (window as unknown as { Strom: { UI: { askResearchBridge(id: string, ms: number): Promise<unknown> } } }).Strom.UI.askResearchBridge(id, 5000), first.id);
        // The one shown goes from the computer's list: the screen stays, its row is still the marked one.
        gw.trees = [other];
        await ask();
        await expect(screen(page)).toBeVisible();
        await page.locator('.tree-switcher-btn').click();
        const rows = page.locator('.bottom-sheet-menu .device-tree-item');
        await expect(rows).toHaveCount(2);
        await expect(page.locator('.bottom-sheet-menu .device-tree-item.active .device-tree-name')).toHaveText(NAME);
        // Another research's screen; from it the tree held here only is shown itself.
        await rows.filter({ hasText: 'Hrotkovi' }).click();
        await expect(page.locator('#current-tree-name')).toHaveText('Hrotkovi');
        await expect(screen(page)).toBeVisible();
        await page.locator('.tree-switcher-btn').click();
        await rows.filter({ hasText: NAME }).click();
        await expect(screen(page)).toBeHidden();
        await expect(josef(page)).toBeVisible();
    });

    test('Cancel of the download: the Research screen stays as it was, no tree', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        let release!: () => void;
        const asked = research(gw, { hold: new Promise<void>(r => { release = r; }) });
        await pairedOnScreen(page, gw);
        await page.locator('#bb-view-table').click();
        await expect(loadToast(page)).toBeVisible({ timeout: 10000 });
        await loadToast(page).getByRole('button', { name: 'Cancel' }).click();
        await expect(loadToast(page)).toHaveCount(0);
        release();
        await page.waitForTimeout(500);
        await expect(screen(page)).toBeVisible();
        await expect(page.locator('#bb-view-research')).toHaveAttribute('aria-current', 'page');
        await expect(page.locator('#tree-container .person-card', { hasText: 'Josef' })).toHaveCount(0);
        expect(asked.trees).toBe(1);
    });

    test('a phone held sideways: two columns, each scrolled on its own', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await seeds(page);
        research(gw);
        await pairedOnScreen(page, gw);
        await expect(screen(page).locator('.phone-sec[data-sec="lines"] .phone-sec__title')).toBeVisible();
        const cols = await page.evaluate(() => {
            const box = (sel: string) => {
                const el = document.querySelector<HTMLElement>(sel)!;
                const r = el.getBoundingClientRect();
                return { left: r.left, right: r.right, top: r.top, overflowY: getComputedStyle(el).overflowY };
            };
            return {
                a: box('.phone-research__col--a'),
                b: box('.phone-research__col--b'),
                dock: box('#phone-dock'),
                wide: document.documentElement.scrollWidth <= window.innerWidth,
                aSecs: [...document.querySelectorAll('.phone-research__col--a .phone-sec')].map(s => (s as HTMLElement).dataset.sec),
                bSecs: [...document.querySelectorAll('.phone-research__col--b .phone-sec')].map(s => (s as HTMLElement).dataset.sec),
            };
        });
        expect(cols.a.right).toBeLessThanOrEqual(cols.b.left + 1);
        expect(cols.a.overflowY).toBe('auto');
        expect(cols.b.overflowY).toBe('auto');
        expect(cols.aSecs).toEqual(['now', 'waiting', 'answered']);
        expect(cols.bSecs).toEqual(['finds', 'lines']);
        // The dock under the right column.
        expect(cols.dock.left).toBeGreaterThanOrEqual(cols.b.left - 1);
        expect(cols.wide, 'no sideways scroll').toBe(true);
        await shot(page, 'vyzkum-844x390');
    });

    test('a tablet is as before: the tree opens at the start, no Research screen, Descendants in the bar', async ({ page }) => {
        await page.setViewportSize({ width: 800, height: 1280 });
        await seeds(page);
        const asked = research(gw);
        await page.goto(gw.pairCode().url);
        await expect(josef(page)).toBeVisible({ timeout: 20000 });
        await expect(page.locator('#device-boot')).toHaveCount(0);
        await expect(screen(page)).toHaveCount(0);
        await expect(page.locator('#bb-view-research')).toBeHidden();
        await expect(page.locator('#bb-view-descendants')).toBeVisible();
        await expect(page.locator('#phone-conn-btn')).toBeHidden();
        expect(asked.trees).toBe(1);
    });
});

/** Two lines at work (each its run), the research's other answers as before; `answer` gives the writes. */
function atWork(gw: FakeGateway, answer: (req: { p: string; m: string; b?: unknown }) => TunnelReply | undefined): void {
    research(gw);
    const at = (m: number): string => new Date(Date.now() - m * 60_000).toISOString();
    const lines = [
        { id: 'G0001', n: 1, name: 'Předci Jana Pýchavky', direction: 'ancestors', way: 'up', state: 'active', tasks: 2, waiting: 1, working: true, since: at(2880), focus: 'P0001' },
        { id: 'G0002', n: 2, name: 'Potomci Josefa Pýchavky', direction: 'descendants', way: 'down', state: 'active', tasks: 1, waiting: 0, working: true, since: at(1800), focus: 'P0003' },
        { id: 'G0003', n: 3, name: 'Bedlovi z Mlýnků', direction: 'ancestors', way: 'up', state: 'paused', tasks: 3, waiting: 0, working: false, since: at(900), focus: 'P0002' },
    ];
    // The research as written: its order and its lines' states.
    gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, {
        lastWorked: undefined,
        lines,
        now: [
            { since: at(35), line: 'G0001', way: 'up', task: { id: 'T0003', text: 'Křest Jana Pýchavky 1851' }, person: 'P0001', run: 'run-a1' },
            { since: at(12), line: 'G0002', way: 'down', task: { id: 'T0009', text: 'Sňatek Josefa Pýchavky' }, person: 'P0003', run: 'run-b2' },
        ],
        runs: [
            { id: 'run-a1', line: 'G0001', way: 'up', since: at(35), state: 'working', task: 'T0003' },
            { id: 'run-b2', line: 'G0002', way: 'down', since: at(12), state: 'working', task: 'T0009' },
        ],
    });
    const glanceAndTree = gw.onTunnel;
    gw.onTunnel = async (req, device) => {
        const reply = answer(req);
        if (reply?.s === 200 && req.p === 'directions/order') {
            (bodyOf(req.b) as { order: string[] }).order.forEach((id, i) => { lines.find(l => l.id === id)!.n = i + 1; });
        }
        const state = /^directions\/(G\d+)\/state$/.exec(req.p);
        if (reply?.s === 200 && state) {
            const d = (bodyOf(req.b) as { do: string }).do;
            lines.find(l => l.id === state[1])!.state = d === 'pause' ? 'paused' : d === 'done' ? 'done' : 'active';
        }
        return reply ?? glanceAndTree(req, device);
    };
}

const nowRows = (page: Page) => screen(page).locator('.phone-sec[data-sec="now"] .phone-line');
const lineRows = (page: Page) => screen(page).locator('.phone-sec[data-sec="lines"] .phone-line');
const sheet = (page: Page) => page.locator('.bottom-sheet-overlay');
/** A tunnelled request's JSON body (sent as its text). */
const bodyOf = (b: unknown): unknown => (typeof b === 'string' ? JSON.parse(b) : b);
const writes = (p: string) => gw.tunnelled.filter(r => r.p === p && r.m === 'POST').map(r => ({ ...r, b: bodyOf(r.b) }));
/** No mark of a research action on the screen nor in a sheet (an action through the bridge has none). */
async function noMarks(page: Page): Promise<void> {
    await expect(page.locator('#phone-research .research-open-mark, #phone-research .research-ai-badge, .bottom-sheet-overlay .research-open-mark, .bottom-sheet-overlay .research-ai-badge')).toHaveCount(0);
    for (const t of await page.locator('#phone-research, .bottom-sheet-overlay').allInnerTexts()) expect(t).not.toMatch(/[◆↗]/);
}

test.describe('Now and Lines (en)', () => {
    test.use({ locale: 'en-US' });

    test('Now with two lines: glyph, line, task, since when, the day; Lines in the order of work', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        atWork(gw, () => undefined);
        await pairedOnScreen(page, gw);
        await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__title')).toHaveText('Now · 2 directions');
        await expect(nowRows(page)).toHaveCount(2);
        await expect(nowRows(page).nth(0).locator('.phone-line__glyph')).toHaveText('↑');
        await expect(nowRows(page).nth(0).locator('.phone-line__name')).toHaveText('Předci Jana Pýchavky');
        await expect(nowRows(page).nth(0).locator('.phone-line__task')).toHaveText('Křest Jana Pýchavky 1851');
        await expect(nowRows(page).nth(0).locator('.phone-line__meta')).toHaveText(/^working since \d/);
        await expect(nowRows(page).nth(1).locator('.phone-line__glyph')).toHaveText('↓');
        await expect(screen(page).locator('.phone-sec__day')).toHaveText('Last 24 h: 1 person · 1 source · 4 saves');
        await expect(lineRows(page).locator('.phone-line__n')).toHaveText(['1', '2', '3']);
        await expect(lineRows(page).nth(2).locator('.phone-line__chip')).toHaveText('paused');
        await expect(lineRows(page).nth(0).locator('.phone-line__meta')).toHaveText('2 tasks');
        // The ⋯ is a 44 px target.
        const more = await nowRows(page).nth(0).locator('.phone-line__more').boundingBox();
        expect(more?.width).toBeGreaterThanOrEqual(44);
        expect(more?.height).toBeGreaterThanOrEqual(44);
        await nowRows(page).nth(0).locator('.phone-line__more').click();
        await expect(sheet(page).locator('.bottom-sheet-menu-title')).toHaveText('Předci Jana Pýchavky');
        await expect(sheet(page).locator('.bottom-sheet-label')).toHaveText([/^Show in tree/, /^Direction actions…/, /^Stop run/]);
        await expect(sheet(page).locator('.bottom-sheet-sub')).toHaveText('the agent on Pracovna stops after the step in progress');
        await noMarks(page);
        await shot(page, 'vyzkum-ted-390');
    });

    test('Stop run: asked first, then runs/stop with the run, the row names the task it stops after', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        atWork(gw, req => (req.p === 'runs/stop' ? { s: 200, body: { head: '4d8b0f2a16c3', run: null } } : undefined));
        await pairedOnScreen(page, gw);
        await nowRows(page).nth(1).locator('.phone-line__more').click();
        await sheet(page).locator('#phone-now-stop').click();
        const ask = page.locator('.dialog-confirm.active');
        await expect(ask).toContainText('Stop the run of the direction Potomci Josefa Pýchavky?');
        await ask.locator('#confirm-cancel-btn').click();
        expect(writes('runs/stop')).toEqual([]);
        await nowRows(page).nth(1).locator('.phone-line__more').click();
        await sheet(page).locator('#phone-now-stop').click();
        await page.locator('.dialog-confirm.active #confirm-ok-btn').click();
        await expect.poll(() => writes('runs/stop').map(r => r.b)).toEqual([{ run: 'run-b2' }]);
        // The run asked to stop names the task it ends after (spec 157 K3.3).
        await expect(nowRows(page).nth(1).locator('.phone-line__meta')).toHaveText('Stops after finishing task T0009 (Sňatek Josefa Pýchavky)');
        await expect(nowRows(page).nth(0).locator('.phone-line__meta')).toHaveText(/^working since/);
    });

    test('Move up: the order sent, the lines numbered again; a 409 puts the row back and says the research is being written', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        let refuse = false;
        atWork(gw, req => {
            if (req.p !== 'directions/order') return undefined;
            if (refuse) return { s: 409, body: { error: 'research.write', code: 'research.write', text: 'Writing in progress' } };
            return { s: 200, body: { head: '4d8b0f2a16c3', order: (bodyOf(req.b) as { order: string[] }).order, ignored: [] } };
        });
        await pairedOnScreen(page, gw);
        await lineRows(page).nth(1).click();
        await expect(sheet(page).locator('.bottom-sheet-menu-title')).toHaveText('Potomci Josefa Pýchavky');
        await expect(sheet(page).locator('.bottom-sheet-menu-sub')).toHaveText('No. 2 in the order of work · 1 task');
        await expect(sheet(page).locator('.bottom-sheet-quiet')).toHaveText('“Work on this direction” (agent) is on Pracovna.');
        await noMarks(page);
        await sheet(page).locator('#phone-line-up').click();
        await expect.poll(() => writes('directions/order').map(r => r.b)).toEqual([{ order: ['G0002', 'G0001', 'G0003'] }]);
        await expect(lineRows(page).locator('.phone-line__name')).toHaveText(['Potomci Josefa Pýchavky', 'Předci Jana Pýchavky', 'Bedlovi z Mlýnků']);
        await expect(lineRows(page).locator('.phone-line__n')).toHaveText(['1', '2', '3']);
        // Refused: the row back where it was, the sentence under the list.
        refuse = true;
        await lineRows(page).nth(2).locator('.phone-line__more').click();
        await sheet(page).locator('#phone-line-first').click();
        await expect.poll(() => writes('directions/order').length).toBe(2);
        await expect(lineRows(page).locator('.phone-line__name')).toHaveText(['Potomci Josefa Pýchavky', 'Předci Jana Pýchavky', 'Bedlovi z Mlýnků']);
        await expect(screen(page).locator('.phone-sec__warn')).toHaveText('The research is being written just now — again in a moment.');
        await expect(page.locator('.toast')).toHaveCount(0);
        await shot(page, 'vyzkum-linie-zapis-390');
        // A write that goes: the sentence gone.
        refuse = false;
        await lineRows(page).nth(1).locator('.phone-line__more').click();
        await sheet(page).locator('#phone-line-down').click();
        await expect.poll(() => writes('directions/order').length).toBe(3);
        await expect(screen(page).locator('.phone-sec__warn')).toHaveCount(0);
    });

    test('End…: asked first, then the line ended through the bridge', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        atWork(gw, req => (/^directions\/G\d+\/state$/.test(req.p) ? { s: 200, body: { head: '4d8b0f2a16c3' } } : undefined));
        await pairedOnScreen(page, gw);
        await lineRows(page).nth(0).locator('.phone-line__more').click();
        await expect(sheet(page).locator('.bottom-sheet-label')).toHaveText(['Move down', 'Pause', 'Show in tree', 'End…']);
        await sheet(page).locator('#phone-line-end').click();
        const ask = page.locator('.dialog-confirm.active');
        await expect(ask).toContainText('End the direction Předci Jana Pýchavky?');
        await expect(ask.locator('#confirm-cancel-btn')).toHaveText('Back');
        await ask.locator('#confirm-ok-btn').click();
        await expect.poll(() => writes('directions/G0001/state').map(r => r.b)).toEqual([{ do: 'done' }]);
        await expect(lineRows(page).nth(0).locator('.phone-line__chip')).toHaveText('ended');
        // A paused line: Resume.
        await lineRows(page).nth(2).locator('.phone-line__more').click();
        await sheet(page).locator('#phone-line-resume').click();
        await expect.poll(() => writes('directions/G0003/state').map(r => r.b)).toEqual([{ do: 'resume' }]);
    });
});

/** The moment of the Finds tests: the page's and the gateway's clock, away from midnight UTC. */
const T = Date.parse('2026-11-25T11:00:00Z');
const ago = (min: number): string => new Date(T - min * 60_000).toISOString();

interface FindLine { kind: string; text: string; at: string; fact?: { kind: string; name: string; what: string }; span?: string; person?: string }
interface FindGroup { key: string; kind: string; name?: string; span?: string; person?: string; lines: FindLine[] }

/** What the research found (Jan four times, a source, a conflict resolved, Marie three days ago), as written. */
function findsOfResearch(): FindGroup[] {
    return [
        { key: 'p:P0001', kind: 'person', name: 'Jan Pýchavka', span: '1851–1919', person: 'P0001', lines: [
            { kind: 'name', text: 'Jan Pýchavka', at: ago(50) },
            { kind: 'child', text: 'Josef Pýchavka (1880)', span: '1880', person: 'P0003', at: ago(40) },
            { kind: 'cited', text: 'Marriage: 1878, Mlýnky', fact: { kind: 'MARR', name: 'Marriage', what: '1878, Mlýnky' }, at: ago(30) },
            { kind: 'fact', text: 'Birth: 3 Mar 1851, Mlýnky', fact: { kind: 'BIRT', name: 'Birth', what: '3 Mar 1851, Mlýnky' }, at: ago(20) },
        ] },
        { key: 'sources', kind: 'sources', lines: [{ kind: 'source', text: 'Register N Mlýnky 1849–1860', at: ago(90) }] },
        { key: 'resolved', kind: 'resolved', lines: [{ kind: 'conflict', text: 'Birth of Marie Bedlová', at: ago(120) }] },
        { key: 'p:P0002', kind: 'person', name: 'Marie Bedlová', span: '1855–1920', person: 'P0002', lines: [
            { kind: 'fact', text: 'Death: 1920, Mlýnky', fact: { kind: 'DEAT', name: 'Death', what: '1920, Mlýnky' }, at: ago(3 * 24 * 60) },
        ] },
    ];
}

/** GET finds as the bridge answers it: the groups since `since` (none: the last 24 hours), newest first, `earlier` before them. */
function findsSince(all: FindGroup[], since: string | undefined): Record<string, unknown> {
    const from = since && Number.isFinite(Date.parse(since)) ? since : ago(24 * 60);
    const groups = all
        .map(g => ({ ...g, lines: g.lines.filter(l => l.at >= from) }))
        .filter(g => g.lines.length)
        .map(g => ({ ...g, at: g.lines.map(l => l.at).sort().at(-1)! }))
        .sort((a, b) => b.at.localeCompare(a.at));
    const earlier = all.flatMap(g => g.lines).map(l => l.at).filter(at => at < from).sort().at(-1);
    return { since: from, groups, ...(earlier ? { earlier } : {}) };
}

const findGroups = (page: Page) => screen(page).locator('.phone-sec[data-sec="finds"] .phone-find');
const findsSum = (page: Page) => screen(page).locator('.phone-sec[data-sec="finds"] .phone-sec__sum');

test.describe('Finds (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });
    let all: FindGroup[];

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        // The gateway's clock goes with the page's (a sealed request carries its time).
        gw.clockOffsetMs = T - Date.now();
        all = findsOfResearch();
        research(gw);
        gw.finds = (_tree: string, q: Record<string, string>) => findsSince(all, q.since);
    });

    test('groups newest first with the prefixes of their lines, at most three, and a dot for each new one; seen after 2 s, the heading moves on the next start', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        await pairedOnScreen(page, gw);
        await expect(findGroups(page)).toHaveCount(3);
        // Read at once (after 2 s in view the dots go).
        const shown = await findGroups(page).evaluateAll(gs => gs.map(g => ({
            name: g.querySelector('.phone-find__name')?.textContent,
            years: g.querySelector('.phone-find__years')?.textContent ?? null,
            lines: Array.from(g.querySelectorAll('.phone-find__line')).map(l => (l as HTMLElement).innerText.replace(/\s+/g, ' ').trim()),
            dots: g.querySelectorAll('.phone-find__dot.is-new').length,
            more: g.querySelector('.phone-find__more')?.textContent ?? null,
        })));
        expect(shown).toEqual([
            { name: 'Jan Pýchavka', years: '1851–1919', lines: ['Birth · 3 Mar 1851, Mlýnky', 'Marriage · 1878, Mlýnky · newly documented', 'Child: Josef Pýchavka · 1880'], dots: 3, more: 'and 1 more' },
            { name: 'New sources', years: null, lines: ['Register N Mlýnky 1849–1860'], dots: 1, more: null },
            { name: 'Resolved', years: null, lines: ['Conflict: Birth of Marie Bedlová'], dots: 1, more: null },
        ]);
        await expect(findsSum(page)).toHaveText('in the last 24 h');
        await expect(findGroups(page).nth(0).locator('.phone-find__at')).toHaveText(/10:40/);
        await expect(findGroups(page).nth(0).locator('.phone-find__dot.is-new').first()).toHaveAttribute('aria-label', 'new');
        // The group is a 44 px target.
        expect((await findGroups(page).nth(0).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await shot(page, 'vyzkum-nalezy-390');
        // 2 s in view: seen, the dots go; the heading stays until the next start.
        await expect(screen(page).locator('.phone-find__dot.is-new')).toHaveCount(0, { timeout: 6000 });
        await expect(findsSum(page)).toHaveText('in the last 24 h');
        await expect(findGroups(page)).toHaveCount(3);
        // The next start: since the newest seen (10:40), nothing new after it, the older finds offered.
        await page.reload();
        await expect(screen(page)).toBeVisible({ timeout: 20000 });
        await expect(findsSum(page)).toHaveText(/^since 10:40/);
        await expect(screen(page).locator('.phone-sec[data-sec="finds"] .phone-sec__body')).toContainText('Nothing new found.');
        // Asked just after what was seen.
        expect(gw.tunnelled.filter(r => r.p === 'finds').map(r => r.q?.since)).toContain('2026-11-25T10:40:00.001Z');
        // Show older finds: the last 31 days, all of them under the list, no dots.
        await screen(page).locator('.phone-sec__link', { hasText: 'Show older finds' }).click();
        await expect(findGroups(page).locator('.phone-find__name')).toHaveText(['Jan Pýchavka', 'New sources', 'Resolved', 'Marie Bedlová']);
        await expect(findGroups(page).nth(0)).toHaveAttribute('data-older', '1');
        await expect(screen(page).locator('.phone-find__dot.is-new')).toHaveCount(0);
        await expect(screen(page).locator('.phone-sec__link', { hasText: 'Show older finds' })).toHaveCount(0);
        await noMarks(page);
    });

    test('a group tapped: all its lines with their times; Show in tree downloads the tree on the person; sources without it', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        await pairedOnScreen(page, gw);
        await findGroups(page).nth(1).click();
        await expect(sheet(page).locator('.bottom-sheet-menu-title')).toHaveText('New sources');
        await expect(sheet(page).locator('.phone-find-sheet__row')).toHaveCount(1);
        await expect(sheet(page).locator('#phone-find-tree')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
        await findGroups(page).nth(0).click();
        await expect(sheet(page).locator('.bottom-sheet-menu-title')).toHaveText('Jan Pýchavka · 1851–1919');
        await expect(sheet(page).locator('.bottom-sheet-menu-sub')).toHaveText(/^4 finds since /);
        await expect(sheet(page).locator('.phone-find-sheet__text')).toHaveText(['Birth · 3 Mar 1851, Mlýnky', 'Marriage · 1878, Mlýnky · newly documented', 'Child: Josef Pýchavka · 1880', 'Name: Jan Pýchavka']);
        await expect(sheet(page).locator('.phone-find-sheet__at')).toHaveText([/10:40/, /10:30/, /10:20/, /10:10/]);
        await expect(sheet(page).locator('#phone-find-tree')).toHaveText(/^Show in tree/);
        await noMarks(page);
        await shot(page, 'vyzkum-nalez-390');
        await sheet(page).locator('#phone-find-tree').click();
        await expect(josef(page)).toBeVisible({ timeout: 20000 });
        await expect(screen(page)).toBeHidden();
        await expect(page.locator('#tree-container .person-card.focused')).toContainText('Jan');
    });

    test('the lines read stay in their place while the research works: what comes, goes and changes above them moves nothing (1225)', async ({ page }) => {
        // The gateway's data are read again every few seconds.
        test.setTimeout(60_000);
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        const line = (i: number): Record<string, unknown> => ({
            id: `G${String(i).padStart(4, '0')}`, n: i, name: `Linie ${i} Pýchavkových`, direction: 'ancestors', way: 'up',
            state: 'active', tasks: 1, waiting: 0, working: false, since: ago(3000), focus: 'P0001',
        });
        let lines = Array.from({ length: 24 }, (_, i) => line(i + 1));
        let now: Record<string, unknown>[] = [];
        gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, { lines, now, lastWorked: undefined });
        await pairedOnScreen(page, gw);
        const main = screen(page).locator('[data-scroll="main"]');
        // As in a browser without scroll anchoring of its own: the app alone keeps the place.
        await page.addStyleTag({ content: '* { overflow-anchor: none !important; }' });
        await expect(lineRows(page)).toHaveCount(24);
        await main.evaluate((el) => {
            const row = [...el.querySelectorAll('.phone-sec[data-sec="lines"] .phone-line')][12];
            el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - 20;
        });
        await page.evaluate(() => {
            const w = window as unknown as { __max: number };
            const find = (): Element => [...document.querySelectorAll('.phone-sec[data-sec="lines"] .phone-line')].find(e => e.textContent?.includes('Linie 15 '))!;
            const from = find().getBoundingClientRect().top;
            w.__max = 0;
            const look = (): void => {
                w.__max = Math.max(w.__max, Math.abs(find().getBoundingClientRect().top - from));
                requestAnimationFrame(look);
            };
            requestAnimationFrame(look);
        });
        for (let i = 0; i < 10; i++) {
            now = Array.from({ length: (i % 3) + 1 }, (_, k) => ({ since: ago(5), line: `G000${k + 1}`, way: 'up', task: { id: `T00${i}${k}`, text: `Křest ${i}/${k}` }, person: 'P0001', run: `run-${k}` }));
            // Lines above the ones read go, the first two in sight with them.
            if (i === 3) lines = lines.filter(l => !['G0002', 'G0012', 'G0013'].includes(String(l.id)));
            if (i === 6) lines = [line(40), ...lines];
            gw.sendEvent({ event: 'change', data: { head: `5e9c1a7b3d${String(10 + i)}`, what: [] } });
            await expect(screen(page).locator('.phone-sec[data-sec="now"]')).toContainText(`Křest ${i}/0`, { timeout: 10_000 });
        }
        expect(await page.evaluate(() => (window as unknown as { __max: number }).__max)).toBeLessThanOrEqual(1);
    });

    test('a find coming with Finds out of view: "1 new ↓" over the screen, a tap brings Finds; nothing moves under the finger', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        // Many lines: Finds can scroll out of view.
        const lines = Array.from({ length: 14 }, (_, i) => ({
            id: `G${String(i + 1).padStart(4, '0')}`, n: i + 1, name: `Linie ${i + 1} Pýchavkových`, direction: 'ancestors', way: 'up',
            state: 'active', tasks: 1, waiting: 0, working: false, since: ago(3000), focus: 'P0001',
        }));
        gw.glance = fakeGlance({ id: PYCH, name: NAME }, { lines, headAt: ago(120), lastWorked: ago(120), day: { persons: 1, sources: 1, saves: 4, since: ago(1440) } });
        await pairedOnScreen(page, gw);
        await expect(findGroups(page)).toHaveCount(3);
        const main = screen(page).locator('[data-scroll="main"]');
        await main.evaluate(el => { el.scrollTop = el.scrollHeight; });
        await expect(screen(page).locator('.phone-sec[data-sec="finds"]')).not.toBeInViewport();
        const pill = screen(page).locator('.phone-finds-new__btn');
        await expect(pill).toBeHidden();
        const before = await main.evaluate(el => el.scrollTop);
        // A new find: the research changed.
        all[0].lines.push({ kind: 'fact', text: 'Occupation: miller', fact: { kind: 'OCCU', name: 'Occupation', what: 'miller' }, at: ago(1) });
        gw.sendEvent({ event: 'change', data: { head: '5e9c1a7b3d20', what: ['person P0001: Jan Pýchavka'] } });
        await expect(pill).toBeVisible({ timeout: 10000 });
        await expect(pill).toHaveText('1 new ↓');
        await expect(findGroups(page).nth(0).locator('.phone-find__line').first()).toContainText('Occupation · miller');
        expect(Math.abs(await main.evaluate(el => el.scrollTop) - before)).toBeLessThanOrEqual(2);
        const box = await pill.boundingBox();
        expect(box?.height).toBeGreaterThanOrEqual(44);
        await shot(page, 'vyzkum-nalezy-nove-390');
        await pill.click();
        await expect(screen(page).locator('.phone-sec[data-sec="finds"]')).toBeInViewport();
        await expect(pill).toBeHidden();
        await noMarks(page);
    });
});

/** The research's other answers as before; GET status says the gateway decides hypotheses; `answer` gives the writes. */
function waitingResearch(gw: FakeGateway, waiting: unknown, answer: (req: { p: string; m: string; b?: unknown }) => TunnelReply | undefined = () => undefined, more: string[] = [],
    features: string[] = []): void {
    research(gw);
    gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, { waiting });
    const before = gw.onTunnel;
    gw.onTunnel = async (req, device) => {
        if (req.p === 'status' && req.m === 'GET') {
            return { s: 200, body: { ok: true, features: ['device.gateway', 'glance', 'finds', 'finds.person', ...features], tree: { id: PYCH, name: NAME },
                device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair', 'hypothesis.decide', ...more], others: 0 } } };
        }
        return answer(req) ?? before(req, device);
    };
}

const waitRows = (page: Page) => screen(page).locator('.phone-sec[data-sec="waiting"] .phone-wait');
const waitRow = (page: Page, id: string) => screen(page).locator(`.phone-sec[data-sec="waiting"] .phone-wait[data-id="${id}"]`);

/**
 * A research that keeps the person's answer until the agent takes it up (spec 185 §7): the item waits until answered,
 * then it is a queued task holding the answer (`GET status/queue`), changed and taken back through the gateway
 * (`POST tasks/<T…>/answer`). `edit`: the reply to a change instead (a refusal).
 */
function answeringResearch(gw: FakeGateway, item: { id: string; what: string } & Record<string, unknown>, device: string,
    o: { edit?: TunnelReply } = {}): { answered: Record<string, unknown> | null } {
    const st: { answered: Record<string, unknown> | null } = { answered: null };
    waitingResearch(gw, { n: 1, items: [item] }, (req) => {
        const b = bodyOf(req.b) as Record<string, unknown> | undefined;
        if (req.p === `waiting/${item.id}` && req.m === 'POST') {
            st.answered = { at: new Date(T).toISOString(), text: b?.text, givenIn: 'app', device: { id: 'dv_kitchen', name: device }, by: 'person', undo: true };
            return { s: 200, body: { task: item.id, head: '4d8b0f2a16c3', pos: 1, answered: st.answered } };
        }
        if (req.p === `tasks/${item.id}/answer` && req.m === 'POST' && st.answered) {
            if (b?.do === 'edit') {
                if (o.edit) return o.edit;
                st.answered = { ...st.answered, at: new Date(T + 60_000).toISOString(), text: b.text };
                return { s: 200, body: { task: item.id, head: '5e9c1a3b27d4', state: 'open', answered: st.answered } };
            }
            if (b?.do === 'undo') {
                st.answered = null;
                return { s: 200, body: { task: item.id, head: '6f0d2b4c38e5', state: 'waiting' } };
            }
        }
        if (req.p === 'status/queue' && req.m === 'GET') {
            const queue = st.answered ? [{ id: item.id, text: item.what, state: 'next', pos: 1, answered: st.answered }] : [];
            return { s: 200, body: { part: 'queue', rev: String(st.answered?.at ?? 'none'), head: '4d8b0f2a16c3', queue } };
        }
        return undefined;
    }, ['waiting.answer.edit'], ['waiting.answer', 'waiting.answer.edit']);
    gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, { waiting: st.answered ? { n: 0, items: [] } : { n: 1, items: [item] } });
    return st;
}

const answeredSec = (page: Page) => screen(page).locator('.phone-sec[data-sec="answered"]');
const answeredRow = (page: Page, id: string) => answeredSec(page).locator(`.phone-answered[data-id="${id}"]`);

/** Nothing of `root` wider than its box (a box that scrolls or clips aside). */
async function nothingWider(root: ReturnType<Page['locator']>): Promise<void> {
    expect(await root.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
        .filter(n => n.scrollWidth > n.clientWidth + 1 && !['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(n).overflowX) && n.clientWidth > 0)
        .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
}

/** The row's parts one under the other, its buttons side by side: nothing over another. */
async function nothingOver(row: ReturnType<Page['locator']>): Promise<void> {
    expect(await row.evaluate((r) => {
        const seen = (n: Element) => { const b = n.getBoundingClientRect(); return b.width > 0 && b.height > 0 ? b : null; };
        const out: string[] = [];
        const parts = Array.from(r.children).map(c => ({ c, b: seen(c) })).filter(x => x.b);
        for (let i = 1; i < parts.length; i++) {
            if (parts[i].b!.top < parts[i - 1].b!.bottom - 0.5) out.push(`${parts[i].c.className} over ${parts[i - 1].c.className}`);
        }
        const btns = Array.from(r.querySelectorAll('button')).map(b => ({ b, r: seen(b) })).filter(x => x.r);
        for (let i = 0; i < btns.length; i++) for (let j = i + 1; j < btns.length; j++) {
            const a = btns[i].r!, c = btns[j].r!;
            if (a.left < c.right - 0.5 && c.left < a.right - 0.5 && a.top < c.bottom - 0.5 && c.top < a.bottom - 0.5) out.push(`${btns[i].b.textContent} × ${btns[j].b.textContent}`);
        }
        const box = r.getBoundingClientRect();
        for (const n of Array.from(r.querySelectorAll<HTMLElement>('*'))) {
            const b = seen(n);
            if (b && (b.right > box.right + 1 || b.left < box.left - 1)) out.push(`${n.className} beyond the row`);
        }
        return out;
    })).toEqual([]);
}

test.describe('Waiting (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });
    const at = (min: number): string => new Date(T - min * 60_000).toISOString();

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    });

    test('seven items: five, then "2 more"; each its kind and only the actions its do offers; a conflict only Keep with the quiet sentence', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        waitingResearch(gw, fakeWaiting(at));
        await seeds(page);
        await pairedOnScreen(page, gw);
        const sec = screen(page).locator('.phone-sec[data-sec="waiting"]');
        await expect(sec.locator('.phone-sec__title')).toHaveText('Waiting · 7');
        await expect(waitRows(page)).toHaveCount(5);
        const shown = await waitRows(page).evaluateAll(rs => rs.map(r => ({
            id: (r as HTMLElement).dataset.id,
            tags: Array.from(r.querySelectorAll('.phone-wait__tag')).filter(t => !(t as HTMLElement).hidden).map(t => t.textContent),
            acts: Array.from(r.querySelectorAll('.phone-wait__btn')).map(b => b.textContent),
            note: (r.querySelector('.phone-wait__note') as HTMLElement).hidden ? null : r.querySelector('.phone-wait__note')!.textContent,
        })));
        expect(shown).toEqual([
            { id: 'T0007', tags: ['Task', 'new'], acts: ['Answer', 'Sent'], note: null },
            { id: 'W-B-P0003', tags: ['Branch'], acts: ['Create direction', 'Keep', 'Never'], note: null },
            { id: 'H0002', tags: ['Hypothesis'], acts: ['Decide…'], note: null },
            { id: 'C0001', tags: ['Conflict', 'new'], acts: ['Keep'], note: 'It is decided on Pracovna.' },
            { id: 'T0011', tags: ['Task'], acts: ['Answer', 'Back to To do'], note: null },
        ]);
        await expect(waitRow(page, 'T0007').locator('.phone-wait__meta')).toHaveText(/^Jan Pýchavka· 30 min/);
        await expect(waitRow(page, 'H0002').locator('.phone-wait__meta-text')).toHaveText(/^agent’s proposal: version A · /);
        await expect(waitRow(page, 'T0011').locator('.phone-wait__meta')).toHaveText(/^Sent /);
        for (const b of await screen(page).locator('.phone-wait__btn').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await expect(sec.locator('.phone-wait-more')).toHaveText('2 more');
        await noMarks(page);
        await expect(screen(page).locator('.phone-sec[data-sec="waiting"]')).not.toContainText(/agent:|Discuss|Leave to the agent/i);
        await shot(page, 'vyzkum-ceka-390');
    });

    test('Answer: the form full screen, sent through the gateway; the row says it was sent', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        waitingResearch(gw, fakeWaiting(at), req => (req.p === 'waiting/T0007' && req.m === 'POST' ? { s: 200, body: { task: 'T0007', head: '4d8b0f2a16c3' } } : undefined), ['media.task']);
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'T0007').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.phone-answer__pick')).toHaveText(['Take photo', 'From gallery', 'File']);
        await sheet.locator('textarea').fill('Found on fol. 12, baptised 3 March 1851.');
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toHaveCount(0);
        expect(writes('waiting/T0007').map(w => w.b)).toEqual([{ do: 'answer', text: 'Found on fol. 12, baptised 3 March 1851.', expect: at(30) }]);
        await expect(waitRow(page, 'T0007').locator('.phone-wait__meta')).toHaveText(/^Sent 11:00/);
        await expect(waitRow(page, 'T0007').locator('.phone-wait__btn')).toHaveCount(0);
        // The tree was never asked for.
        expect(gw.tunnelled.filter(r => r.p === 'tree.ged')).toHaveLength(0);
    });

    /** A letter waiting for its answer, the research's question with it (spec 185). */
    const letter = () => ({ n: 1, items: [{
        id: 'T0012', kind: 'letter', section: 'letter', phase: 'todo', what: 'Letter to the parish of Mlýnky about the baptism of Jan Pýchavka',
        on: 'Ask the parish whether it holds the baptism of Jan Pýchavka (around 1851) and a copy of the entry.', at: at(30),
        group: { key: 'to:Parish of Mlýnky', name: 'Parish of Mlýnky', kind: 'office' }, person: 'P0001', do: ['answer', 'sent'],
    }] });

    test('Answer to a letter (spec 185 §7): its heading, the question, the sentence of the queue, first through the gateway; Process now with agent.start opens the start of this task', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        gw.agent = { start: true };
        waitingResearch(gw, letter(), req => (req.p === 'waiting/T0012' && req.m === 'POST' ? { s: 200, body: { task: 'T0012', head: '4d8b0f2a16c3', pos: 1 } } : undefined),
            ['agent.start'], ['waiting.answer', 'waiting.answer.edit']);
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'T0012').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await expect(sheet.locator('.waiting-answer__label')).toHaveText('Answer about the letter');
        await expect(sheet.locator('.waiting-answer__ask')).toHaveText(/^Ask the parish whether it holds the baptism/);
        await expect(sheet.locator('.waiting-answer__hint')).toHaveText('The answer is saved with the task and the task goes back to the queue as the first one. The agent takes it up in its next work.');
        const now = sheet.locator('.phone-answer__now');
        await expect(now).toContainText('Process now');
        await expect(now.locator('.research-ai-badge')).toHaveCount(1);
        await expect(now.locator('.research-open-mark')).toHaveCount(1);
        await expect(now).toHaveAttribute('aria-disabled', 'true');
        const box = (await now.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(box.width - (await sheet.locator('.phone-answer__send').boundingBox())!.width)).toBeLessThanOrEqual(1);
        expect(await sheet.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
            .filter(n => n.scrollWidth > n.clientWidth + 1 && !['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(n).overflowX) && n.clientWidth > 0)
            .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
        await sheet.locator('textarea').fill('The parish holds it: baptised 3 March 1851.');
        await now.click();
        await expect(sheet).toHaveCount(0);
        expect(writes('waiting/T0012').map(w => w.b)).toEqual([{ do: 'answer', text: 'The parish holds it: baptised 3 March 1851.', expect: at(30), first: true }]);
        const start = page.locator('#device-agent-sheet');
        await expect(start).toBeVisible();
        await expect(start.locator('#device-agent-title')).toContainText('Process now');
        await expect(start.locator('.device-agent__first')).toHaveText('First up: Letter to the parish of Mlýnky about the baptism of Jan Pýchavka (T0012) · with the answer of 11:00 AM');
    });

    test('Answer without agent.start or without waiting.answer.edit: no Process now; the sentence says it cannot be changed afterwards', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        waitingResearch(gw, letter(), () => undefined, [], ['waiting.answer']);
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'T0012').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await expect(sheet.locator('.waiting-answer__hint')).toHaveText(/It cannot be changed afterwards\.$/);
        await expect(sheet.locator('.phone-answer__now')).toHaveCount(0);
    });

    test('Answered (spec 185 §7): no "Sent" row, the task under Answered with its line and text; Edit answer saves through the gateway; Take back makes it wait again', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const item = letter().items[0];
        answeringResearch(gw, item, 'Phone in the kitchen');
        await seeds(page);
        await pairedOnScreen(page, gw);
        await expect(waitRow(page, 'T0012')).toBeVisible();
        await expect(answeredSec(page)).toBeHidden();
        await waitRow(page, 'T0012').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await sheet.locator('textarea').fill('The parish holds it: baptised 3 March 1851.');
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toHaveCount(0);
        // Not the local "Sent 11:00" row: the task under Answered, as the Queue shows it.
        await expect(waitRow(page, 'T0012')).toHaveCount(0);
        await expect(answeredSec(page).locator('.phone-sec__title')).toHaveText('Answered · the agent takes it up');
        const row = answeredRow(page, 'T0012');
        await expect(row.locator('.live-queue-kind[data-kind="answered"]')).toHaveText('Answered');
        await expect(row.locator('.phone-wait__text')).toHaveText(item.what);
        await expect(row.locator('.phone-wait__meta-text')).toHaveText(/^Answered 11:00\sAM on the device Phone in the kitchen · the agent takes it up$/);
        // The task's number quiet at the line's end (1216).
        await expect(row.locator('.phone-wait__code')).toHaveText('T0012');
        await expect(row.locator('.phone-answered__text')).toHaveText('The parish holds it: baptised 3 March 1851.');
        await expect(row.locator('.phone-wait__btn')).toHaveText(['Edit answer', 'Take back']);
        for (const b of await row.locator('.phone-wait__btn').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await noMarks(page);
        expect(gw.tunnelled.filter(r => r.p === 'status/queue').length).toBeGreaterThan(0);

        // Edit answer: the form full screen with the answer's text, Save through the gateway (expect: its at).
        await row.getByRole('button', { name: 'Edit answer' }).click();
        const edit = page.locator('#phone-waiting-answer[data-kind="edit"]');
        await expect(edit.locator('#phone-waiting-answer-title')).toHaveText('Edit answer');
        await expect(edit.locator('.waiting-answer__hint')).toHaveText('The fix replaces the answer. The task keeps its place in the queue.');
        await expect(edit.locator('textarea')).toHaveValue('The parish holds it: baptised 3 March 1851.');
        await edit.locator('textarea').fill('The parish holds it: baptised 3 March 1851; a copy is on its way.');
        await edit.getByRole('button', { name: 'Save' }).click();
        await expect(edit).toHaveCount(0);
        expect(writes('tasks/T0012/answer').map(w => w.b)).toEqual([
            { do: 'edit', text: 'The parish holds it: baptised 3 March 1851; a copy is on its way.', expect: new Date(T).toISOString() },
        ]);
        await expect(row.locator('.phone-answered__text')).toHaveText('The parish holds it: baptised 3 March 1851; a copy is on its way.');

        // Take back: its confirmation under the row, then the task waits again.
        await row.getByRole('button', { name: 'Take back' }).click();
        const undo = row.locator('.live-queue-undo');
        await expect(undo.locator('.live-queue-undo__text')).toHaveText('The answer is removed and the task waits again.');
        await expect(row.locator('.phone-wait__acts')).toBeHidden();
        await expect(undo.locator('.live-queue-undo__go')).toBeFocused();
        await undo.locator('.live-queue-undo__keep').click();
        await expect(undo).toHaveCount(0);
        await expect(row.locator('.phone-wait__btn')).toHaveText(['Edit answer', 'Take back']);
        await row.getByRole('button', { name: 'Take back' }).click();
        await row.locator('.live-queue-undo__go').click();
        await expect(answeredSec(page)).toBeHidden();
        expect(writes('tasks/T0012/answer').map(w => w.b)[1]).toEqual({ do: 'undo', expect: new Date(T + 60_000).toISOString() });
        await expect(waitRow(page, 'T0012').locator('.phone-wait__btn').first()).toHaveText('Answer');
    });

    test('Answered: the agent took it up meanwhile — the sentence, no tag, no actions', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const item = letter().items[0];
        answeringResearch(gw, item, 'Phone in the kitchen', { edit: { s: 409, body: { code: 'answer.taken', error: 'taken up already' } } });
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'T0012').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await sheet.locator('textarea').fill('The parish holds it.');
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        const row = answeredRow(page, 'T0012');
        await row.getByRole('button', { name: 'Edit answer' }).click();
        await sheet.locator('textarea').fill('The parish holds it, a copy follows.');
        await sheet.getByRole('button', { name: 'Save' }).click();
        await expect(sheet).toHaveCount(0);
        await expect(row).toHaveAttribute('data-answered', 'taken');
        await expect(row.locator('.phone-wait__meta-text')).toHaveText('The agent is already working on the answer; it cannot be changed or taken back now.');
        await expect(row.locator('.live-queue-kind')).toBeHidden();
        await expect(row.locator('.phone-wait__btn')).toHaveCount(0);
        await expect(row.locator('.phone-answered__text')).toHaveText('The parish holds it.');
    });

    test('a check of a site (spec 175 K1.2): three choices and a note, no files, sent as device/check through the gateway', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const waiting = fakeWaiting(at);
        waiting.items[0] = { ...waiting.items[0], kind: 'check', section: 'web', what: 'Check what is online: Register N Mlýnky 1849–1860' };
        waitingResearch(gw, waiting, req => (req.p === 'device/check/T0007' && req.m === 'POST'
            ? { s: 200, body: { task: 'T0007', check: 'view', state: 'done', head: '4d8b0f2a16c3', parent: '4d8b0f2a16c3' } } : undefined), ['waiting.check']);
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'T0007').getByRole('button', { name: 'Answer' }).click();
        const sheet = page.locator('#phone-waiting-answer');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.phone-answer__pick')).toHaveCount(0);
        const send = sheet.getByRole('button', { name: 'Send answer' });
        await expect(send).toHaveAttribute('aria-disabled', 'true');
        for (const c of await sheet.locator('.waiting-answer__choice').all()) expect((await c.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await sheet.locator('.waiting-answer__radio[value="view"]').check();
        await sheet.locator('textarea').fill('Only in the reading room.');
        await send.click();
        await expect(sheet).toHaveCount(0);
        expect(writes('device/check/T0007').map(w => w.b)).toEqual([{ check: 'view', text: 'Only in the reading room.', expect: at(30) }]);
        expect(writes('waiting/T0007')).toEqual([]);
        await noMarks(page);
    });

    test('a branch: Keep sends its answer, the row goes; a refusal says the quiet sentence at the row', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        let refuse = true;
        waitingResearch(gw, fakeWaiting(at), (req) => {
            if (req.p !== 'waiting/W-B-P0003' || req.m !== 'POST') return undefined;
            if (refuse) {
                refuse = false;
                return { s: 503, body: { code: 'busy' } };
            }
            return { s: 200, body: { branch: 'B0002', answer: 'keep', head: '4d8b0f2a16c3' } };
        });
        await seeds(page);
        await pairedOnScreen(page, gw);
        const row = waitRow(page, 'W-B-P0003');
        await row.getByRole('button', { name: 'Keep' }).click();
        await expect(row.locator('.phone-wait__problem')).toHaveText('Not saved, the research is busy.');
        await row.getByRole('button', { name: 'Keep' }).click();
        await expect(row).toHaveCount(0);
        expect(writes('waiting/W-B-P0003').map(w => w.b)).toEqual([{ do: 'keep' }, { do: 'keep' }]);
        await expect(screen(page).locator('.phone-sec[data-sec="waiting"] .phone-sec__title')).toHaveText('Waiting · 6');
    });

    test('a hypothesis: Decide… offers its versions; one sends device/hypothesis/<H>, the row says it is decided', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        waitingResearch(gw, fakeWaiting(at), req => (req.p === 'device/hypothesis/H0002' && req.m === 'POST' ? { s: 200, body: {} } : undefined));
        await seeds(page);
        await pairedOnScreen(page, gw);
        await waitRow(page, 'H0002').getByRole('button', { name: 'Decide…' }).click();
        await expect(sheet(page).locator('.bottom-sheet-menu-title')).toContainText('Was Marie Bedlová born in Mlýnky?');
        await expect(sheet(page)).toContainText('Version B holds');
        await expect(sheet(page)).toContainText('As the agent proposes');
        await sheet(page).getByText('Version A holds').click();
        await expect(waitRow(page, 'H0002').locator('.phone-wait__meta')).toHaveText('Decided in the research · version A');
        // No task, no number (1216).
        await expect(waitRow(page, 'H0002').locator('.phone-wait__code')).toBeHidden();
        await expect(waitRow(page, 'H0002').locator('.phone-wait__btn')).toHaveCount(0);
        expect(writes('device/hypothesis/H0002').map(w => w.b)).toEqual([{ variant: 'A' }]);
    });

    test('nothing waits: the heading goes, one quiet sentence', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        waitingResearch(gw, { n: 0, items: [] });
        await seeds(page);
        await pairedOnScreen(page, gw);
        const sec = screen(page).locator('.phone-sec[data-sec="waiting"]');
        await expect(sec.locator('.phone-sec__quiet')).toHaveText('Nothing is waiting.');
        await expect(sec.locator('.phone-sec__head')).toBeHidden();
        await expect(sec.locator('.phone-wait')).toHaveCount(0);
    });
});

/**
 * The dock (§6): Take photo across, From gallery | File under it; the batch of the screen's research with its
 * person searched through the bridge (`people?q=`), the queue's strip over the buttons and the dot on Research.
 */
const PNG = readFileSync('e2e/fixtures/avatar.png');
const photo = (name: string, n: number) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`mlynky-${n}`)]) });
const ACCEPTS = {
    mode: 'research', sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } },
};
const PEOPLE = [
    { id: 'P0003', name: 'Josef Pýchavka', span: '1880–1944', place: 'Mlýnky' },
    { id: 'P0001', name: 'Jan Pýchavka', span: '1851–1919', place: 'Mlýnky' },
];

interface DockAsked extends Asked {
    /** Every `people` query. */
    people: string[];
    /** Every `batch/<id>/done` body. */
    done: unknown[];
}

/** The research of `research()` that also takes files of devices and searches its people; `holdDone`: the batch's end waits for it. */
function dockResearch(gw: FakeGateway, o: { holdDone?: Promise<void> } = {}): DockAsked {
    const asked = research(gw) as DockAsked;
    asked.people = [];
    asked.done = [];
    const base = gw.onTunnel;
    gw.onTunnel = async (req, device): Promise<TunnelReply | undefined> => {
        if (req.p === 'status' && req.m === 'GET') {
            return { s: 200, body: {
                ok: true, tree: { id: PYCH, name: NAME }, head: '3c7a9e1f05b2', links: ['send', 'open', 'live', 'app', 'setup'], accepts: ACCEPTS,
                features: ['device.gateway', 'glance', 'finds', 'finds.person', 'people.search'],
                device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair', 'media.put'] },
            } };
        }
        if (req.p === 'people') {
            const q = String(req.q?.q ?? '');
            asked.people.push(q);
            return { s: 200, body: { people: PEOPLE.filter(p => p.name.toLowerCase().includes(q.toLowerCase())) } };
        }
        if (/^batch\/[^/]+\/done$/.test(req.p)) {
            if (o.holdDone) await o.holdDone;
            asked.done.push(typeof req.b === 'string' ? JSON.parse(req.b) : req.b);
            return { s: 200, body: { ok: true, inputs: gw.media.length, known: 0, refused: 0, tasks: [] } };
        }
        return base(req, device);
    };
    return asked;
}

const dock = (page: Page) => page.locator('#phone-dock');
const DLG = '#batch-modal .batch-dialog';

test.describe('Dock (en)', () => {
    test.use({ locale: 'en-US' });

    test('Take photo across, From gallery | File under it; gallery photos with a person found through the bridge, the strip and the dot while they go', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        let release!: () => void;
        const asked = dockResearch(gw, { holdDone: new Promise<void>(r => { release = r; }) });
        await pairedOnScreen(page, gw);
        const btns = dock(page).locator('.phone-dock__btn');
        await expect(btns).toHaveText(['Take photo', 'From gallery', 'File']);
        const [cam, gal, file] = await Promise.all([0, 1, 2].map(i => btns.nth(i).boundingBox()));
        expect(Math.round(cam!.height)).toBe(48);
        expect(Math.round(cam!.width)).toBe(390 - 32);
        expect(Math.round(gal!.height)).toBe(44);
        expect(Math.round(file!.y)).toBe(Math.round(gal!.y));
        expect(gal!.y).toBeGreaterThan(cam!.y + cam!.height);
        // Nothing sent or waiting: no strip, no dot.
        await expect(dock(page).locator('.phone-dock__queue')).toBeHidden();
        await expect(page.locator('#bb-research-dot')).toBeHidden();
        await shot(page, 'dock-en-390');

        // From gallery: the chooser opens within the tap; the batch of the screen's research, its grid.
        const chooser = page.waitForEvent('filechooser');
        await btns.nth(1).click();
        await (await chooser).setFiles([photo('IMG_3101.png', 1), photo('IMG_3102.png', 2)]);
        const dlg = page.locator(DLG);
        await expect(dlg.locator('.batch-grid .batch-cell:not(.batch-cell-add)')).toHaveCount(2);
        await expect(dlg).toContainText(NAME);
        await dlg.locator('[data-act="next"]').click();

        // The person: searched in the research (not the tree, never downloaded), at most 8, "years · place".
        const search = dlg.locator('#batch-phone-person .phone-person__input');
        await expect(dlg.locator('.phone-person__note')).toHaveText('Searched in the research on Pracovna, at most 8 people. The tree is not downloaded for it.');
        await search.fill('Pých');
        const hits = dlg.locator('.phone-person__hit');
        await expect(hits).toHaveCount(2);
        await expect(hits.first().locator('.phone-person__name')).toHaveText('Josef Pýchavka');
        await expect(hits.first().locator('.phone-person__sub')).toHaveText('1880–1944 · Mlýnky');
        expect(asked.people).toEqual(['Pých']);
        await search.fill('Zzzz');
        await expect(dlg.locator('.phone-person__none')).toHaveText('No one found.');
        await search.fill('Josef');
        await expect(hits).toHaveCount(1);
        await hits.first().click();
        await expect(dlg.locator('.batch-person-name')).toHaveText('Josef Pýchavka');
        await expect(dlg.locator('.batch-person-span')).toHaveText('1880–1944');
        await shot(page, 'dock-person-en-390');

        // Handed over: while the batch goes the strip says so and Research has its dot.
        await dlg.locator('[data-act="go"]').click();
        const strip = dock(page).locator('.phone-dock__queue');
        await expect(strip).toHaveText('2 photos · sending 2 of 2');
        await expect(strip.locator('.phone-dock__queue-bar')).toBeVisible();
        await expect(page.locator('#bb-research-dot')).toBeVisible();
        release();
        await expect(dlg.locator('.batch-confirm-title')).toHaveText('✓ 2 of 2 photos are in the research');
        await expect(dlg.locator('.batch-done-text')).toHaveText('Sorting by the agent is started on the computer with the research.');
        await expect(strip).toHaveText('2 of 2 photos are in the research');
        await expect(page.locator('#bb-research-dot')).toBeHidden();
        expect(gw.media.every(m => m.tree === PYCH && m.meta['X-Strom-Person'] === 'P0003')).toBe(true);
        expect(gw.media).toHaveLength(2);
        expect(asked.done).toHaveLength(1);
        expect(asked.done[0]).toMatchObject({ person: 'P0003' });
        expect(asked.trees).toBe(0);
        await dlg.locator('.batch-footer [data-act="close"]').click();
        // Done for 5 s, then no strip.
        await expect(strip).toBeHidden({ timeout: 8000 });
    });

    test('File takes any file, a PDF too', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        const asked = dockResearch(gw);
        await pairedOnScreen(page, gw);
        const chooser = page.waitForEvent('filechooser');
        await dock(page).locator('.phone-dock__btn', { hasText: 'File' }).click();
        const fc = await chooser;
        expect(await fc.element().getAttribute('accept')).toBeNull();
        await fc.setFiles([{ name: 'kupni-smlouva.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n') }]);
        const dlg = page.locator(DLG);
        await expect(dlg.locator('.batch-grid .batch-cell:not(.batch-cell-add)')).toHaveCount(1);
        await dlg.locator('[data-act="next"]').click();
        await dlg.locator('[data-act="go"]').click();
        await expect(dlg.locator('.batch-confirm-title')).toContainText('1 of 1');
        expect(gw.media).toHaveLength(1);
        expect(decodeURIComponent(String(gw.media[0].meta['X-Strom-Name']))).toBe('kupni-smlouva.pdf');
        expect(asked.trees).toBe(0);
    });

    test('held sideways the dock is one row', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await seeds(page);
        dockResearch(gw);
        await pairedOnScreen(page, gw);
        const btns = dock(page).locator('.phone-dock__btn');
        await expect(btns).toHaveCount(3);
        const boxes = await Promise.all([0, 1, 2].map(i => btns.nth(i).boundingBox()));
        expect(new Set(boxes.map(b => Math.round(b!.y))).size).toBe(1);
        expect(boxes[0]!.width).toBeGreaterThan(boxes[1]!.width);
        expect(boxes.every(b => Math.round(b!.height) >= 44)).toBe(true);
        await shot(page, 'dock-en-844-landscape');
    });
});

/** The UI check of spec 185 on a device's Research screen: the answer's sheet in German, light and dark, a long office. */
test.describe('Answer on a device (de, spec 185 §7)', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });
    const at = (min: number): string => new Date(T - min * 60_000).toISOString();
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    });
    for (const theme of ['light', 'dark'] as const) {
        test(`at 390 (${theme}): the letter's sheet with the question, the sentence and Process now fits`, async ({ page }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            await page.emulateMedia({ colorScheme: theme });
            gw.agent = { start: true };
            waitingResearch(gw, { n: 1, items: [{
                id: 'T0012', kind: 'letter', section: 'letter', phase: 'todo', what: 'Brief an das Pfarramt Mlýnky nad Bystřicí wegen der Taufe von Jan Pýchavka',
                on: 'Das Pfarramt fragen, ob es die Taufe von Jan Pýchavka (um 1851) führt und eine Abschrift des Eintrags schicken kann.', at: at(30),
                group: { key: 'to:Pfarramt Mlýnky nad Bystřicí', name: 'Pfarramt Mlýnky nad Bystřicí', kind: 'office' }, person: 'P0001', do: ['answer', 'sent'],
            }] }, () => undefined, ['agent.start'], ['waiting.answer', 'waiting.answer.edit']);
            await seeds(page);
            await pairedOnScreen(page, gw);
            await waitRow(page, 'T0012').locator('.phone-wait__btn').first().click();
            const sheet = page.locator('#phone-waiting-answer');
            await expect(sheet.locator('.waiting-answer__label')).toHaveText('Antwort zum Brief');
            await sheet.locator('textarea').fill('Das Pfarramt hat den Eintrag: getauft am 3. März 1851.');
            await expect(sheet.locator('.phone-answer__now')).toContainText('Jetzt bearbeiten');
            expect(await sheet.evaluate((o) => [o, ...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && !['hidden', 'clip', 'auto', 'scroll'].includes(getComputedStyle(n).overflowX) && n.clientWidth > 0)
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
            const send = (await sheet.locator('.phone-answer__send').boundingBox())!;
            const now = (await sheet.locator('.phone-answer__now').boundingBox())!;
            expect(now.y).toBeGreaterThanOrEqual(send.y + send.height);
            expect(now.y + now.height).toBeLessThanOrEqual(844);
            const snap = process.env.SNIMKY_185;
            if (snap) await page.screenshot({ path: `${snap}/185-telefon-zarizeni-390-${theme}.png` });
        });
    }
});

/** The UI check of spec 185 §7: Answered on a device's Research screen in German, light and dark, a long office. */
test.describe('Answered on a device (de, spec 185 §7)', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    });
    for (const theme of ['light', 'dark'] as const) {
        test(`at 390 (${theme}): Answered, Antwort ändern and Zurücknehmen fit, nothing over another`, async ({ page }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            await page.emulateMedia({ colorScheme: theme });
            const item = {
                id: 'T0012', kind: 'letter', section: 'letter', phase: 'todo', what: 'Brief an das Pfarramt Mlýnky nad Bystřicí wegen der Taufe von Jan Pýchavka',
                on: 'Das Pfarramt fragen, ob es die Taufe von Jan Pýchavka (um 1851) führt.', at: new Date(T - 30 * 60_000).toISOString(),
                group: { key: 'to:Pfarramt Mlýnky nad Bystřicí', name: 'Pfarramt Mlýnky nad Bystřicí', kind: 'office' }, person: 'P0001', do: ['answer', 'sent'],
            };
            answeringResearch(gw, item, 'Handy in der Küche');
            await seeds(page);
            await pairedOnScreen(page, gw);
            await waitRow(page, 'T0012').locator('.phone-wait__btn').first().click();
            const sheet = page.locator('#phone-waiting-answer');
            await sheet.locator('textarea').fill('Das Pfarramt Mlýnky nad Bystřicí hat den Eintrag: getauft am 3. März 1851, Pate Josef aus Smrkov; eine Abschrift kommt mit der Post.');
            await sheet.locator('.phone-answer__send').click();
            await expect(sheet).toHaveCount(0);
            const row = answeredRow(page, 'T0012');
            await expect(answeredSec(page).locator('.phone-sec__title')).toHaveText('Beantwortet · der Agent bearbeitet sie');
            await expect(row.locator('.live-queue-kind')).toHaveText('Beantwortet');
            await expect(row.locator('.phone-wait__meta')).toContainText('auf dem Gerät Handy in der Küche');
            await expect(row.locator('.phone-wait__btn')).toHaveText(['Antwort ändern', 'Zurücknehmen']);
            await nothingWider(screen(page));
            await nothingOver(row);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
            const snap = process.env.SNIMKY_185;
            await row.scrollIntoViewIfNeeded();
            if (snap) await page.screenshot({ path: `${snap}/185d-odpovezeno-390-${theme}.png` });

            await row.getByRole('button', { name: 'Zurücknehmen' }).click();
            await expect(row.locator('.live-queue-undo__text')).toHaveText('Die Antwort wird entfernt und die Aufgabe wartet wieder.');
            for (const b of await row.locator('.live-queue-undo button').all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
            await nothingWider(screen(page));
            await nothingOver(row);
            if (snap) await page.screenshot({ path: `${snap}/185d-vzit-zpet-390-${theme}.png` });
            await row.locator('.live-queue-undo__keep').click();

            await row.getByRole('button', { name: 'Antwort ändern' }).click();
            const edit = page.locator('#phone-waiting-answer[data-kind="edit"]');
            await expect(edit.locator('#phone-waiting-answer-title')).toHaveText('Antwort ändern');
            await expect(edit.locator('.phone-answer__send')).toHaveText('Speichern');
            await nothingWider(edit);
            const save = (await edit.locator('.phone-answer__send').boundingBox())!;
            expect(save.height).toBeGreaterThanOrEqual(44);
            expect(save.y + save.height).toBeLessThanOrEqual(844);
            if (snap) await page.screenshot({ path: `${snap}/185d-upravit-390-${theme}.png` });
        });
    }
});

test.describe('Dock (de)', () => {
    test.use({ locale: 'de-DE' });

    test('the German buttons stay on one line at 360 px', async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 780 });
        await seeds(page);
        dockResearch(gw);
        await pairedOnScreen(page, gw);
        const btns = dock(page).locator('.phone-dock__btn');
        await expect(btns).toHaveText(['Foto aufnehmen', 'Aus der Galerie', 'Datei']);
        const cut = await btns.evaluateAll(els => els.filter(el => {
            const label = el.querySelector('span')!;
            return label.scrollWidth > label.clientWidth || el.scrollWidth > el.clientWidth;
        }).map(el => el.textContent));
        expect(cut).toEqual([]);
        await shot(page, 'dock-de-360');
    });
});

// ——— States (§8, 3.6): without the computer, unpaired, an archive, empty; light, dark, de ———

/** A date `min` minutes before the fixed clock T. */
const atT = (min: number): string => new Date(T - min * 60_000).toISOString();

/** The research's glance dated by T: one line at work, one paused, the seven of Waiting. `tree`/`line`: longer names. */
function stateGlance(o: Record<string, unknown> = {}, names: { tree?: string; line?: string } = {}): Record<string, unknown> {
    return fakeGlance({ id: PYCH, name: names.tree ?? NAME }, {
        headAt: atT(120),
        lastWorked: atT(120),
        day: { persons: 2, sources: 1, saves: 5, since: atT(1440) },
        lines: [
            { id: 'G0001', n: 1, name: names.line ?? 'Předci Jana Pýchavky', direction: 'ancestors', way: 'up', state: 'active', tasks: 2, waiting: 1, working: true, since: atT(2880), focus: 'P0001' },
            { id: 'G0002', n: 2, name: 'Potomci Josefa Pýchavky', direction: 'descendants', way: 'down', state: 'paused', tasks: 1, waiting: 0, working: false, since: atT(1800), focus: 'P0003' },
        ],
        now: [{ since: atT(35), line: 'G0001', way: 'up', task: { id: 'T0003', text: 'Křest Jana Pýchavky 1851' }, person: 'P0001', run: 'run-a1' }],
        runs: [{ id: 'run-a1', line: 'G0001', way: 'up', since: atT(35), state: 'working', task: 'T0003' }],
        waiting: fakeWaiting(atT),
        ...o,
    });
}

/** Finds dated by T: one person, new sources; `earlier`: older ones to show. */
function stateFinds(o: { earlier?: boolean; none?: boolean } = {}): Record<string, unknown> {
    return {
        since: atT(1440),
        groups: o.none ? [] : [
            { key: 'person:P0001', kind: 'person', name: 'Jan Pýchavka', span: '1851–1919', person: 'P0001', at: atT(30),
                lines: [{ kind: 'fact', text: 'Narozen 3. 3. 1851 v Mlýnkách', at: atT(30) }, { kind: 'cited', text: 'Sňatek 1878', at: atT(40) }] },
            { key: 'sources', kind: 'sources', at: atT(90), lines: [{ kind: 'source', text: 'Matrika Mlýnky 1851', at: atT(90) }] },
        ],
        ...(o.earlier ? { earlier: atT(3 * 1440) } : {}),
    };
}

/** The research of the States' tests: `glance` and `finds` as given, the tree as `research()`. */
function stateResearch(gw: FakeGateway, glance: unknown = stateGlance(), finds: unknown = stateFinds()): Asked {
    const asked = research(gw);
    gw.glance = glance;
    gw.finds = finds;
    return asked;
}

const connState = (page: Page): Promise<string | undefined> =>
    page.evaluate(() => (globalThis as unknown as { __stromDevice?: { connection(): { state: string } | null } }).__stromDevice?.connection()?.state);
const qline = (page: Page) => screen(page).locator('#device-qline');
const conn = (page: Page) => page.locator('#current-tree-conn');

/** The computer away: each connection closed; the quiet line under the screen's header. */
async function goAway(page: Page): Promise<void> {
    gw.unreachable = true;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => connState(page), { timeout: 15000 }).toBe('unreachable');
    await expect(qline(page)).toBeVisible();
}

/** The keys kept in a store of the device's IndexedDB. */
async function storeKeys(page: Page, store: string): Promise<string[]> {
    return page.evaluate(async (store) => {
        const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('strom-device'); r.onsuccess = () => resolve(r.result); });
        if (!db.objectStoreNames.contains(store)) { db.close(); return []; }
        const keys = await new Promise<IDBValidKey[]>((resolve) => { const r = db.transaction(store).objectStore(store).getAllKeys(); r.onsuccess = () => resolve(r.result); });
        db.close();
        return keys.map(String);
    }, store);
}

/**
 * Nothing of the screen past its width (the screen, its columns, sections, the quiet line, the dock) and nothing
 * over anything else: the quiet line under the header, the content above the dock, the dock and the screen off the bar.
 */
async function expectScreenFits(page: Page, label: string): Promise<void> {
    const m = await page.evaluate(() => {
        const vis = (el: Element): boolean => {
            const r = el.getBoundingClientRect();
            const cs = getComputedStyle(el);
            return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
        };
        const name = (el: Element): string => el.id || (typeof el.className === 'string' ? el.className : el.tagName);
        const scr = document.getElementById('phone-research')!;
        const wide = [scr, ...scr.querySelectorAll<HTMLElement>('.phone-research__main, .phone-research__col, .phone-sec, .phone-sec__body, #phone-dock, #device-qline')]
            .filter(vis).filter(el => el.scrollWidth > el.clientWidth + 0.5).map(name);
        const box = scr.getBoundingClientRect();
        const out = [...scr.querySelectorAll('*')].filter(vis).filter((el) => {
            const r = el.getBoundingClientRect();
            return r.right > box.right + 0.5 || r.left < box.left - 0.5;
        }).map(name);
        const rect = (el: Element | null): DOMRect | null => (el && vis(el) ? el.getBoundingClientRect() : null);
        const meet = (a: DOMRect | null, b: DOMRect | null): boolean => !!a && !!b
            && a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const main = scr.querySelector('.phone-research__main')!;
        // Upright the content scrolls in one box; sideways in its two columns.
        const content = getComputedStyle(main).display === 'contents'
            ? [...scr.querySelectorAll('.phone-research__col')].map(rect)
            : [rect(main)];
        const dock = rect(document.getElementById('phone-dock'));
        const bar = rect(document.getElementById('bottom-bar'));
        const header = rect(document.querySelector('.toolbar'));
        const line = rect(document.getElementById('device-qline'));
        const over: string[] = [];
        if (content.some(c => meet(c, dock))) over.push('content × dock');
        if (meet(dock, bar)) over.push('dock × bar');
        if (meet(box, bar)) over.push('screen × bar');
        if (meet(line, header)) over.push('quiet line × header');
        if (line && content.some(c => meet(c, line))) over.push('content × quiet line');
        if (meet(box, header)) over.push('screen × header');
        return { page: document.documentElement.scrollWidth - window.innerWidth, wide, out, over };
    });
    expect(m.page, `${label}: the page scrolls sideways`).toBeLessThanOrEqual(0);
    expect(m.wide, `${label}: scrolls sideways`).toEqual([]);
    expect(m.out, `${label}: past the screen`).toEqual([]);
    expect(m.over, `${label}: overlaps`).toEqual([]);
}

test.describe('States (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    });

    test('without the computer: the last state, its actions grey, the dock goes on; back: a toast and the state read again', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        const asked = stateResearch(gw);
        await pairedOnScreen(page, gw);
        await expect(nowRows(page)).toHaveCount(1);
        await expect(waitRows(page)).toHaveCount(5);
        await expect(conn(page)).toHaveText('on computer Pracovna');
        await goAway(page);
        await expect(qline(page)).toContainText('The computer Pracovna is not reachable. The state shown is the last one known (');
        await expect(qline(page).locator('[data-act="retry"]')).toHaveText('Try again');
        await expect(conn(page)).toHaveText('Pracovna not reachable');
        await expect(conn(page).locator('.phone-dot')).toHaveClass(/is-error/);
        // The last state known stays: Now, Waiting, Finds, Lines.
        await expect(nowRows(page)).toHaveCount(1);
        await expect(lineRows(page)).toHaveCount(2);
        await expect(waitRows(page)).toHaveCount(5);
        await expect(findGroups(page)).toHaveCount(2);
        // Its actions grey: ⋯, the answers; a tap on a row asks nothing.
        const more = screen(page).locator('.phone-line__more');
        await expect(more).toHaveCount(3);
        for (const b of await more.all()) await expect(b).toBeDisabled();
        expect(await more.first().evaluate(el => getComputedStyle(el).opacity)).toBe('0.5');
        const acts = screen(page).locator('.phone-wait__btn');
        expect(await acts.count()).toBeGreaterThan(0);
        for (const b of await acts.all()) await expect(b).toBeDisabled();
        expect(await acts.first().evaluate(el => getComputedStyle(el).opacity)).toBe('0.5');
        await lineRows(page).first().locator('.phone-line__name').click();
        await expect(sheet(page)).toHaveCount(0);
        // The dock goes on.
        for (const b of await dock(page).locator('.phone-dock__btn').all()) await expect(b).toBeEnabled();
        await expectScreenFits(page, 'away 390');
        await shot(page, 'stav-bez-spojeni-en-390');

        // Back: the toast, the state read again, the actions back.
        const glances = asked.glances;
        gw.unreachable = false;
        await qline(page).locator('[data-act="retry"]').click();
        await expect(page.locator('.toast[data-kind="device-back"]')).toHaveText(/Reconnected/, { timeout: 15000 });
        await expect(qline(page)).toHaveCount(0);
        await expect(conn(page)).toHaveText('on computer Pracovna');
        await expect.poll(() => asked.glances, { timeout: 10000 }).toBeGreaterThan(glances);
        for (const b of await more.all()) await expect(b).toBeEnabled();
        await lineRows(page).first().locator('.phone-line__more').click();
        await expect(sheet(page)).toBeVisible();
    });

    test('without the computer and no state held: one sentence and the dock', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        research(gw);
        gw.finds = null;
        const base = gw.onTunnel;
        // The research offers the screen, its glance never answers.
        gw.onTunnel = async (req, device) => (req.p === 'glance' ? { s: 503, body: { code: 'busy' } } : base(req, device));
        await pairedOnScreen(page, gw);
        await goAway(page);
        await expect(qline(page)).toContainText('The computer Pracovna is not reachable.');
        await expect(qline(page)).not.toContainText('last one known');
        await expect(screen(page).locator('.phone-sec:not([hidden])')).toHaveCount(1);
        await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__quiet')).toHaveText('The research’s state is not on this device yet.');
        await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__head')).toBeHidden();
        await expect(screen(page).locator('.phone-research__more[data-act="overview"]')).toBeHidden();
        await expect(dock(page).locator('.phone-dock__btn')).toHaveCount(3);
        await expectScreenFits(page, 'no state 390');
        await shot(page, 'stav-bez-stavu-en-390');
    });

    test('unpaired: the last state and the tree held here go, the screen says nothing is here; paired again, nothing old', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        const asked = stateResearch(gw);
        await pairedOnScreen(page, gw);
        await expect(nowRows(page)).toHaveCount(1);
        // The tree opened once (held here), then the screen again.
        await page.locator('#bb-view-family').click();
        await expect(josef(page)).toBeVisible({ timeout: 15000 });
        await page.locator('#bb-view-research').click();
        await expect(screen(page)).toBeVisible();
        await expect.poll(() => storeKeys(page, 'research')).toEqual([PYCH]);
        expect(await page.evaluate((id) => !!window.Strom.TreeManager.findTreeByResearchId(id), PYCH)).toBe(true);

        await page.route('**/device/x', route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ code: 'device.unpaired' }) }));
        await page.evaluate(() => window.dispatchEvent(new Event('online')));
        await expect.poll(() => connState(page), { timeout: 15000 }).toBe('unpaired');
        await expect(qline(page)).toContainText('This device is no longer paired with Pracovna. To pair again: scan the QR code on the computer with the research.');
        await expect(qline(page).locator('[data-act="retry"]')).toHaveCount(0);
        await expect(conn(page)).toHaveText('not paired with Pracovna');
        await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__quiet')).toHaveText('The research’s state is not on this device yet.');
        await expect(screen(page).locator('.phone-sec:not([hidden])')).toHaveCount(1);
        await expect(dock(page).locator('.phone-dock__btn')).toHaveCount(3);
        // Gone from the device: the state, the tree held here.
        await expect.poll(() => storeKeys(page, 'research')).toEqual([]);
        await expect.poll(() => page.evaluate((id) => !!window.Strom.TreeManager.findTreeByResearchId(id), PYCH)).toBe(false);
        await expectScreenFits(page, 'unpaired 390');
        await shot(page, 'stav-odparovano-en-390');

        // Paired again, its research not answering the screen yet: nothing of the old state, the tree not here.
        await page.unroute('**/device/x');
        const base = gw.onTunnel;
        gw.finds = null;
        gw.onTunnel = async (req, device) => (req.p === 'glance' ? { s: 503, body: { code: 'busy' } } : base(req, device));
        const trees = asked.trees;
        await page.goto(gw.pairCode().url);
        await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
        await expect(screen(page)).toBeVisible({ timeout: 15000 });
        await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__quiet')).toHaveText('The research’s state is not on this device yet.');
        await expect(screen(page)).not.toContainText('Předci Jana Pýchavky');
        await expect(findGroups(page)).toHaveCount(0);
        expect(await page.evaluate((id) => !!window.Strom.TreeManager.findTreeByResearchId(id), PYCH)).toBe(false);
        expect(asked.trees).toBe(trees);
    });

    test('an archive: no Now nor Lines, Waiting and Finds without actions, "Archive · read-only" in the switcher', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        stateResearch(gw, stateGlance({ tree: { id: PYCH, name: NAME, lang: 'cs', state: 'archive', kind: 'research', persons: 3, families: 1, ged: { bytes: 2048, head: '3c7a9e1f05b2' } } }));
        gw.trees = [{ id: PYCH, name: NAME, archive: true }];
        await pairedOnScreen(page, gw);
        await expect(waitRows(page)).toHaveCount(5);
        await expect(screen(page).locator('.phone-sec:not([hidden])')).toHaveCount(2);
        await expect(screen(page).locator('.phone-sec[data-sec="now"]')).toBeHidden();
        await expect(screen(page).locator('.phone-sec[data-sec="lines"]')).toBeHidden();
        await expect(findGroups(page)).toHaveCount(2);
        await expect(screen(page).locator('.phone-wait__btn')).toHaveCount(0);
        await expect(conn(page)).toHaveText('Archive · read-only');
        await expect(conn(page).locator('.phone-dot')).toHaveClass(/is-on/);
        await expectScreenFits(page, 'archive 390');
        await shot(page, 'stav-archiv-en-390');
    });

    test('the tree held here opens at once; "updating…" in the switcher while its newer version is asked', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        // A research that says what it takes (status with `accepts`): asked again on each opening.
        const asked = dockResearch(gw);
        gw.glance = stateGlance();
        gw.finds = stateFinds();
        await pairedOnScreen(page, gw);
        await page.locator('#bb-view-family').click();
        await expect(josef(page)).toBeVisible({ timeout: 15000 });
        await page.locator('#bb-view-research').click();
        await expect(screen(page)).toBeVisible();
        await expect(conn(page)).toHaveText('on computer Pracovna');
        let release!: () => void;
        let hold: Promise<void> | null = new Promise<void>(r => { release = r; });
        const base = gw.onTunnel;
        gw.onTunnel = async (req, device) => {
            if (req.p === 'status' && hold) await hold;
            return base(req, device);
        };
        await page.locator('#bb-view-family').click();
        await expect(josef(page)).toBeVisible();
        expect(asked.trees).toBe(1);
        await expect(conn(page)).toHaveText('on computer Pracovna · updating…');
        await expect(conn(page).locator('.phone-dot')).toHaveClass(/is-wait/);
        hold = null;
        release();
        await expect(conn(page)).toHaveText('on computer Pracovna', { timeout: 15000 });
        await expect(conn(page).locator('.phone-dot')).toHaveClass(/is-on/);
    });

    test('empty: one quiet sentence each (Now, Waiting without its heading, Finds with older ones, Lines)', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await seeds(page);
        stateResearch(gw, stateGlance({ now: [], runs: [], lastWorked: undefined, lines: [], waiting: { n: 0, items: [] } }), stateFinds({ none: true, earlier: true }));
        await pairedOnScreen(page, gw);
        const sec = (k: string) => screen(page).locator(`.phone-sec[data-sec="${k}"]`);
        await expect(sec('now').locator('.phone-sec__quiet')).toHaveText('This tree has not been worked on yet.');
        await expect(sec('waiting').locator('.phone-sec__quiet')).toHaveText('Nothing is waiting.');
        await expect(sec('waiting').locator('.phone-sec__head')).toBeHidden();
        await expect(sec('finds').locator('.phone-sec__quiet')).toHaveText('Nothing new found.');
        await expect(sec('finds').locator('.phone-sec__link')).toHaveText('Show older finds');
        await expect(sec('lines').locator('.phone-sec__quiet')).toHaveText('The research has no directions yet. A new direction is made on the computer with the research.');
        await expectScreenFits(page, 'empty 390');
        await shot(page, 'stav-prazdny-en-390');
    });
});

test.describe('States (de): light and dark, upright and sideways', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });
    const TREE_DE = 'Pýchavkovi z Mlýnků nad Hřibovou Lhotou';
    const LINE_DE = 'Vorfahren von Bohumil Pýchavka aus Mlýnky nad Potokem';

    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    });

    for (const [width, height] of [[390, 844], [844, 390]] as const) {
        test(`${width}×${height}: the screen, then without the computer — nothing overflows or overlaps`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await seeds(page);
            stateResearch(gw, stateGlance({}, { tree: TREE_DE, line: LINE_DE }));
            gw.trees = [{ id: PYCH, name: TREE_DE, archive: false }];
            await pairedOnScreen(page, gw);
            await expect(nowRows(page)).toHaveCount(1);
            await expect(screen(page).locator('.phone-sec[data-sec="now"] .phone-sec__title')).toHaveText(/^Jetzt/);
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await expectScreenFits(page, `de ${width} ${scheme}`);
                await shot(page, `stav-de-${width}x${height}-${scheme}`);
            }
            await goAway(page);
            await expect(qline(page)).toContainText('nicht erreichbar');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await expectScreenFits(page, `de away ${width} ${scheme}`);
                await shot(page, `stav-de-bez-spojeni-${width}x${height}-${scheme}`);
            }
        });
    }
});
