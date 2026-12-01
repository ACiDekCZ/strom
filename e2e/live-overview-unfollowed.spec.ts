import { test, expect, Page } from '@playwright/test';
import { BRIDGE, FakeBridge, HEAD, UUID, fakeBridge, links, openResearch, pauseClock, poll, researchGed } from './research-bridge.js';
import { seedSetting } from './helpers.js';

/**
 * The Research overview without following (spec 057 §7, K1.8–K1.11): opened
 * from the Research menu (first item, "Follow live" second with no mark),
 * from its bridge with the tiles, the sections and the strip "Follow live"
 * while the tree stays the user's and editable; an agent who begins is said
 * in the strip, nothing switches by itself; "Follow live" there follows; the
 * bridge not answering: the state "not running · Turn on", Awaiting action
 * "as of" what was said last, the lines from the tree's file, nothing of the
 * agent's work; a phone of 390 px from the tree only. Invented data (the
 * Fíškovi of Čapkov); the bridge is answered by page.route; a fixed clock.
 */

const NOW = new Date('2026-11-10T10:30:00Z');
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const LINKS = ['send', 'open', 'live', 'app', 'setup', 'chat'];
const WAITING = [{ id: 'T0001', what: 'Confirm the baptism of Jan Fíšek' }, { id: 'T0002', what: 'Which register of Čapkov?' }];
const AGENT = { who: 'agent-matriky', since: '2026-11-10T10:20:00Z', task: 'křest Jana Fíška, Čapkov 1862', person: 'P0003', research: 'G0001', session: 'N0132' };
const DIRECTIONS = [
    { id: 'G0001', name: 'Předci Josefa Fíška', state: 'active', direction: 'ancestors', focus: 'P0001', order: 1, tasks: 3, waiting: 0, working: false, since: '2026-11-01T08:00:00Z' },
    { id: 'G0002', name: 'Předci Anny Svobodové', state: 'active', direction: 'ancestors', focus: 'P0002', order: 2, tasks: 1, waiting: 0, working: false, since: '2026-11-02T08:00:00Z' },
];
const QUEUE = [{ id: 'T0101', text: 'Matriky Čapkov', state: 'next', research: 'G0001' }];

/** The research tree with one line in its file (HEAD `_STROM_DIRECTION`), Josef and Jan in it. */
const GED = researchGed()
    .replace('1 CHAR UTF-8', ['1 CHAR UTF-8', '1 _STROM_DIRECTIONS Y', '1 _STROM_DIRECTION G0001', '2 NAME Předci Josefa Fíška',
        '2 TYPE ancestors', '2 _FOCUS P0001', '2 STAT active'].join('\n'))
    .replace('1 REFN P0001\n2 TYPE strom-research\n', '1 REFN P0001\n2 TYPE strom-research\n1 _STROM_DIRECTION G0001\n2 TYPE line\n')
    .replace('1 REFN P0003\n2 TYPE strom-research\n', '1 REFN P0003\n2 TYPE strom-research\n1 _STROM_DIRECTION G0001\n2 TYPE line\n');

/** The research tree, its bridge known here and answering (nobody at work); not followed. */
async function researchTree(page: Page, opts: { size?: { width: number; height: number }; working?: unknown[]; clock?: 'install' } = {}): Promise<FakeBridge> {
    // `install`: the page's time stepped by the test (a limit passed without waiting for it).
    if (opts.clock === 'install') await page.clock.install({ time: NOW });
    else await page.clock.setFixedTime(NOW);
    await page.setViewportSize(opts.size ?? { width: 1440, height: 900 });
    await openResearch(page, { ged: GED });
    const bridge = await fakeBridge(page, {
        accepts: ACCEPTS, links: LINKS, waiting: WAITING, treeGed: GED,
        statusExtra: { working: opts.working ?? [], researches: DIRECTIONS, queue: QUEUE },
    });
    await poll(page);
    return bridge;
}

const ov = (page: Page) => page.locator('#research-overview');
const strip = (page: Page) => ov(page).locator('.research-overview__follow');
const following = (page: Page) => page.evaluate(() => window.Strom.UI.isFollowingActiveResearch());
const readOnly = (page: Page) => page.evaluate(() => window.Strom.DataManager.isReadOnly() || window.Strom.DataManager.isLiveFollowing());
const sectionTitles = (page: Page) => ov(page).locator('.research-overview__body .live-section__title').allTextContents();

/** The research's stream: its hello says what the status does. */
async function helloStream(page: Page): Promise<void> {
    await page.route(`${BRIDGE}/events*`, route => route.fulfill({
        status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
        body: `event: hello\ndata: ${JSON.stringify({ tree: { id: UUID, name: 'Fíškovi' }, head: HEAD, links: LINKS, accepts: ACCEPTS, working: [], waiting: WAITING, queue: QUEUE, researches: DIRECTIONS })}\n\n`,
    }));
}

/** The overview from the Research menu's first item. */
async function openFromMenu(page: Page): Promise<void> {
    await page.locator('#research-menu-btn').click();
    const first = page.locator('#research-menu > .research-menu-group > .tree-switcher-action').first();
    await expect(first).toHaveAttribute('id', 'research-item-overview');
    await first.click();
    await expect(ov(page)).toBeVisible();
}

/** The status says someone is at work (or nobody), and the regular ask takes it in. */
async function setWorking(page: Page, bridge: FakeBridge, working: unknown[]): Promise<void> {
    bridge.statusExtra = { ...bridge.statusExtra, working };
    await poll(page);
}

test.describe('the Research overview without following', () => {
    test('the menu: Research overview first, Follow live second with no mark', async ({ page }) => {
        await researchTree(page);
        await page.locator('#research-menu-btn').click();
        const items = page.locator('#research-menu > .research-menu-group > .tree-switcher-action');
        await expect(items.nth(0)).toHaveAttribute('id', 'research-item-overview');
        await expect(items.nth(0)).toContainText('Research overview');
        await expect(items.nth(1)).toHaveAttribute('id', 'research-item-live');
        await expect(items.nth(1).locator('.research-open-mark, .ai-badge')).toHaveCount(0);
    });

    test('from its bridge: the tiles, the sections and the strip, the tree editable, refreshed when', async ({ page }) => {
        const bridge = await researchTree(page);
        await openFromMenu(page);
        // Not followed: the tree stays the user's (nothing loaded, nothing locked).
        expect(await following(page)).toBe(false);
        expect(await readOnly(page)).toBe(false);
        // The head: no Stop, no follow switch; the strip under it.
        await expect(ov(page).locator('.research-overview__head .live-panel-action')).toHaveCount(0);
        await expect(ov(page).locator('.live-follow-btn')).toHaveCount(0);
        await expect(strip(page)).toBeVisible();
        await expect(strip(page).locator('.research-overview__follow-note')).toHaveText('The tree switches to the research version and cannot be edited.');
        const btn = strip(page).locator('.research-overview__follow-live');
        await expect(btn).toHaveText('Follow live');
        await expect(btn).not.toHaveClass(/is-filled/);
        await expect(strip(page).locator('.research-overview__agent-started')).toHaveCount(0);
        // The state with when the bridge last answered; the 24 h tile beside it.
        const cells = ov(page).locator('.research-overview__summary .research-overview__cell');
        await expect(cells.first().locator('.research-overview__cell-sub')).toContainText('refreshed');
        await expect(ov(page).locator('.research-overview__summary')).toHaveClass(/research-overview__summary--n2|research-overview__summary--n3/);
        // The sections as when following: Awaiting action with its tasks, the directions, the queue.
        await expect(ov(page)).toContainText('Confirm the baptism of Jan Fíšek');
        await expect(ov(page).locator('.research-direction[data-direction="G0001"]')).toBeVisible();
        expect(await sectionTitles(page)).toEqual(['Now', 'Awaiting action · 2', 'Directions · 2 active', 'Diary', 'Queue']);
        // No line about turning it on (the research runs).
        await expect(ov(page).locator('.research-overview__after-on')).toHaveCount(0);
        // The tree can be edited meanwhile.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = Object.values(dm.getData().persons).find((p: any) => p.firstName === 'Jan') as any;
            dm.updatePerson(jan.id, { birthPlace: 'Čapkov' });
        });
        expect(await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons) as any[]).find(p => p.firstName === 'Jan').birthPlace)).toBe('Čapkov');
        // The bridge was asked; nothing of following (no stream, no research tree loaded).
        expect((bridge.seen ?? []).some(s => s.endsWith('/events') || s.endsWith('/tree.ged'))).toBe(false);
        // × closes it; the tree as it was.
        await ov(page).locator('.research-overview__close').click();
        await expect(ov(page)).toHaveCount(0);
        expect(await readOnly(page)).toBe(false);
    });

    test('the queue says a task\'s kind (story, history) with a small tag; a task without it has none', async ({ page }) => {
        const bridge = await researchTree(page);
        bridge.statusExtra = {
            ...bridge.statusExtra, queue: [
                { id: 'T0101', text: 'Matriky Čapkov', state: 'next', research: 'G0001' },
                { id: 'T0102', text: 'Příběh Jana Fíška', state: 'next', research: 'G0001', kind: 'story' },
                { id: 'T0103', text: 'Požár Čapkova 1874', state: 'next', research: 'G0001', kind: 'history' },
            ],
        };
        await poll(page);
        await openFromMenu(page);
        const rows = ov(page).locator('.live-queue-row[data-task]');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(0).locator('.live-queue-kind')).toHaveCount(0);
        await expect(rows.nth(1).locator('.live-queue-kind')).toHaveText('story');
        await expect(rows.nth(2).locator('.live-queue-kind')).toHaveText('history');
        // Quiet: the row's light text colour, a hairline frame.
        const look = await rows.nth(1).locator('.live-queue-kind').evaluate(el => {
            const cs = getComputedStyle(el);
            return { size: parseFloat(cs.fontSize), border: cs.borderTopStyle };
        });
        expect(look.size).toBeLessThanOrEqual(12);
        expect(look.border).toBe('solid');
    });

    test('an agent begins while it is open: said in the strip, the button filled, nothing switches or locks', async ({ page }) => {
        const bridge = await researchTree(page);
        await openFromMenu(page);
        await setWorking(page, bridge, [AGENT]);
        const said = strip(page).locator('.research-overview__agent-started');
        await expect(said).toHaveText('The agent started');
        await expect(said).toHaveAttribute('role', 'status');
        await expect(strip(page).locator('.research-overview__follow-live')).toHaveClass(/is-filled/);
        // The work is seen in Now; following has not begun.
        await expect(ov(page)).toContainText('agent-matriky');
        expect(await following(page)).toBe(false);
        expect(await readOnly(page)).toBe(false);
        // The agent stops: the strip as before.
        await setWorking(page, bridge, []);
        await expect(said).toHaveCount(0);
        await expect(strip(page).locator('.research-overview__follow-live')).not.toHaveClass(/is-filled/);
    });

    test('an agent already at work when it opens is not news', async ({ page }) => {
        await researchTree(page, { working: [AGENT] });
        await openFromMenu(page);
        await expect(strip(page)).toBeVisible();
        await expect(strip(page).locator('.research-overview__agent-started')).toHaveCount(0);
    });

    test('"Follow live" in the strip follows the research through its bridge; the overview stays open, now followed', async ({ page }) => {
        const bridge = await researchTree(page);
        // The research's stream: its hello says what the status does.
        await page.route(`${BRIDGE}/events*`, route => route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
            body: `event: hello\ndata: ${JSON.stringify({ tree: { id: UUID, name: 'Fíškovi' }, head: HEAD, links: LINKS, accepts: ACCEPTS, working: [], waiting: WAITING, queue: QUEUE, researches: DIRECTIONS })}\n\n`,
        }));
        await openFromMenu(page);
        await strip(page).locator('.research-overview__follow-live').click();
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
        expect((bridge.seen ?? []).some(s => s.endsWith('/tree.ged'))).toBe(true);
        // Followed now: the overview open, Stop in its head, no strip.
        await expect(ov(page)).toBeVisible();
        await expect(ov(page).locator('.research-overview__head .live-panel-action')).toHaveText('End following');
        await expect(strip(page)).toHaveCount(0);
        // The menu: the overview first, Stop following second.
        await page.locator('#research-menu-btn').click();
        const items = page.locator('#research-menu > .research-menu-group > .tree-switcher-action');
        await expect(items.nth(0)).toHaveAttribute('id', 'research-item-overview');
        await expect(items.nth(1)).toHaveAttribute('id', 'research-item-stop');
        await expect(page.locator('#research-item-live')).toHaveCount(0);
    });

    test('"Follow live" says its work at once and holds it till following is on; a second ask meanwhile starts nothing', async ({ page }) => {
        const bridge = await researchTree(page);
        await helloStream(page);
        await openFromMenu(page);
        const gets = bridge.treeGets ?? 0;
        // The research is slow to answer: its status held, then its tree.
        let answer!: () => void;
        bridge.statusGate = new Promise<void>(r => { answer = r; });
        bridge.treeDelayMs = 1500;
        const btn = strip(page).locator('.research-overview__follow-live');
        // The state is there in the very click (network work: no 120 ms wait).
        const atClick = await page.evaluate(() => {
            const b = document.querySelector<HTMLElement>('#research-overview .research-overview__follow-live')!;
            b.click();
            return { busy: b.getAttribute('aria-busy'), text: b.textContent };
        });
        expect(atClick).toEqual({ busy: 'true', text: expect.stringContaining('Connecting to the research…') });
        // A second click, and the Research menu's "Follow live": nothing more is started.
        await page.evaluate(() => document.querySelector<HTMLElement>('#research-overview .research-overview__follow-live')!.click());
        expect(await page.evaluate(() => (window.Strom.UI as unknown as { startFollowLive(o: string): Promise<string> }).startFollowLive('menu'))).toBe('busy');
        await expect(btn).toHaveAttribute('aria-busy', 'true');
        // The status answers; the tree loads: its step.
        answer();
        await expect(btn).toContainText('Loading the tree from the research…');
        await expect(btn).toHaveAttribute('aria-busy', 'true');
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
        expect(bridge.treeGets).toBe(gets + 1);
        await expect(strip(page)).toHaveCount(0);
    });

    test('"Follow live" working in German at 1024: the note keeps a readable width, the button goes under it', async ({ page }) => {
        await seedSetting(page, 'language', 'de');
        const bridge = await researchTree(page, { size: { width: 1024, height: 900 } });
        // A tablet: the Research menu sits under More; opened as its button would.
        await page.evaluate(() => window.Strom.UI.openResearchMenu());
        await page.locator('#research-item-overview').click();
        await expect(ov(page)).toBeVisible();
        bridge.statusGate = new Promise<void>(() => { /* the research does not answer while it is measured */ });
        const note = strip(page).locator('.research-overview__follow-note');
        const btn = strip(page).locator('.research-overview__follow-live');
        await btn.click();
        await expect(btn).toHaveAttribute('aria-busy', 'true');
        await expect(btn).toContainText('Verbindung zur Forschung wird hergestellt…');
        const n = (await note.boundingBox())!;
        const b = (await btn.boundingBox())!;
        // Its working words three times its idle width did squeeze the note into a column broken mid-word.
        expect(n.width).toBeGreaterThanOrEqual(170);
        expect(b.y >= n.y + n.height - 1 || b.x >= n.x + n.width - 1).toBe(true);
        expect(await strip(page).evaluate(s => s.scrollWidth - s.clientWidth)).toBeLessThanOrEqual(0);
    });

    test('"Follow live" that cannot connect: the state ends and the dialog says why', async ({ page }) => {
        const bridge = await researchTree(page);
        await openFromMenu(page);
        bridge.statusCode = 404;
        const btn = strip(page).locator('.research-overview__follow-live');
        const busy = await page.evaluate(() => {
            const b = document.querySelector<HTMLElement>('#research-overview .research-overview__follow-live')!;
            b.click();
            return b.getAttribute('aria-busy');
        });
        expect(busy).toBe('true');
        await expect(page.locator('#research-connect-failed')).toBeVisible({ timeout: 15000 });
        await expect(btn).not.toHaveAttribute('aria-busy', 'true');
        await expect(btn).toHaveText('Follow live');
        expect(await following(page)).toBe(false);
    });

    test('the Research menu\'s "Follow live": the menu closes, a progress toast says the work till following is on', async ({ page }) => {
        const bridge = await researchTree(page);
        await helloStream(page);
        let answer!: () => void;
        bridge.statusGate = new Promise<void>(r => { answer = r; });
        await page.locator('#research-menu-btn').click();
        await page.locator('#research-item-live').click();
        await expect(page.locator('#research-item-live')).toBeHidden();
        const toast = page.locator('.toast--progress');
        await expect(toast).toContainText('Connecting to the research…');
        answer();
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
        await expect(toast).toHaveCount(0);
    });

    test('the Research menu\'s "Follow live" waiting for the bridge: the browser\'s question said in its progress toast, no toast of its own over it', async ({ page }) => {
        const bridge = await researchTree(page);
        await helloStream(page);
        let answer!: () => void;
        bridge.statusGate = new Promise<void>(r => { answer = r; });
        await page.locator('#research-menu-btn').click();
        await page.locator('#research-item-live').click();
        const toast = page.locator('.toast--progress');
        await expect(toast.locator('.toast-title')).toHaveText('Connecting to the research…');
        // After a moment (1.5 s) the words about the browser's question: in the same toast, under its title.
        await expect(toast.locator('.t-sub')).toHaveText(
            'If the browser asks about “Access other apps and services on this device”, choose Allow.');
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveCount(0);
        await expect(toast.locator('.toast-title')).toHaveText('Connecting to the research…');
        // The status answers: the tree's step takes the line's place.
        answer();
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveCount(0);
    });

    test('"Follow live" in the strip waiting for the bridge: the browser\'s question under its button, no toast of its own', async ({ page }) => {
        const bridge = await researchTree(page);
        await helloStream(page);
        await openFromMenu(page);
        let answer!: () => void;
        bridge.statusGate = new Promise<void>(r => { answer = r; });
        const btn = strip(page).locator('.research-overview__follow-live');
        await btn.click();
        await expect(btn).toHaveAttribute('aria-busy', 'true');
        const line = page.locator('.busy-msg.busy-step');
        await expect(line).toHaveText('If the browser asks about “Access other apps and services on this device”, choose Allow.');
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveCount(0);
        await expect(btn).toContainText('Connecting to the research…');
        answer();
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
        await expect(line).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="research-connect"]')).toHaveCount(0);
    });

    test('the bridge not answering: not running · Turn on, Awaiting action as of then, the lines from the file, nothing of the agent', async ({ page }) => {
        const bridge = await researchTree(page);
        // What the research said is remembered on this device; then it stops answering.
        bridge.down = true;
        await poll(page);
        await openFromMenu(page);
        expect(await readOnly(page)).toBe(false);
        await expect(ov(page).locator('.research-overview__head .live-dot')).toHaveClass(/live-dot--off/);
        await expect(strip(page)).toHaveCount(0);
        const summary = ov(page).locator('.research-overview__summary');
        await expect(summary).toHaveClass(/research-overview__summary--n1/);
        await expect(summary.locator('.research-overview__cell')).toHaveCount(1);
        await expect(summary).toContainText('The research is not running');
        // Turn on stands under the state at the cell's left, not centred in its own line.
        const turnOn = summary.locator('.research-overview__cell.is-off .link-button');
        await expect(turnOn).toHaveCSS('text-align', 'left');
        // The overview draws itself anew from its timers: the button, its cell and the cell's padding are read in one
        // script run, so a redraw cannot come between them (separate reads gave a null box, CI of 30 Nov 2026, and a
        // detached cell's empty padding gave NaN, CI of 1 Dec 2026); a detached button is measured again.
        await expect.poll(() => turnOn.evaluate(btn => {
            const cell = btn.closest('.research-overview__cell');
            if (!btn.isConnected || !cell) return Infinity;
            const pad = parseFloat(getComputedStyle(cell).paddingLeft);
            const d = Math.abs(btn.getBoundingClientRect().left - (cell.getBoundingClientRect().left + pad));
            return Number.isFinite(d) ? d : Infinity;
        })).toBeLessThanOrEqual(2);
        // Awaiting action from memory, with when it was said.
        await expect(ov(page)).toContainText('Confirm the baptism of Jan Fíšek');
        await expect(ov(page).locator('.research-overview__as-of').first()).toContainText('as of');
        // The lines as the tree's file says them: the name and its people.
        const line = ov(page).locator('.research-overview__line[data-direction="G0001"]');
        await expect(line.locator('.research-overview__line-name')).toHaveText('Předci Josefa Fíška');
        await expect(line.locator('.research-overview__line-meta')).toHaveText('2 people');
        // No Now, Diary or Queue: one line names them.
        const titles = await sectionTitles(page);
        expect(titles).not.toContain('Queue');
        expect(titles).not.toContain('Now');
        await expect(ov(page).locator('.research-overview__after-on')).toHaveText(/^.+: once the research is on\.$/);
        await expect(ov(page).locator('.research-overview__after-on')).toContainText('Queue');
        await expect(ov(page).locator('.research-overview__after-on')).toContainText('Diary');
        // It answers again: the overview takes it in by itself.
        bridge.down = false;
        await poll(page);
        await expect(strip(page)).toBeVisible();
        await expect(ov(page).locator('.research-overview__after-on')).toHaveCount(0);
    });

    // After a restart of the computer (1126): Turn on started the bridge, but the overview still said Turn on, and its
    // second click stopped the research that had just come up (the overview's button was the switch).
    test('Turn on: "Switching on…" at once, the research on by the quiet link and taken in by itself; Turn on never stops it', async ({ page }) => {
        const bridge = await researchTree(page);
        bridge.down = true;
        await poll(page);
        await openFromMenu(page);
        const cell = ov(page).locator('.research-overview__summary .research-overview__cell.is-off');
        const turnOn = cell.locator('.research-overview__turn-on');
        await expect(turnOn).toHaveText('Turn on');
        await turnOn.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        await expect(turnOn).toHaveText('Switching on…');
        await expect(turnOn).toBeDisabled();
        // The research comes up: the overview takes it in without the regular ask (its strip, no Turn on).
        bridge.down = false;
        await expect(strip(page)).toBeVisible({ timeout: 10_000 });
        await expect(ov(page).locator('.research-overview__turn-on')).toHaveCount(0);
        // Turn on asked once more (a button drawn before): nothing stops the research.
        await page.evaluate((id) => window.Strom.UI.startResearchLive(id), await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId()));
        expect((bridge.seen ?? []).filter(s => s === 'POST /live')).toEqual([]);
        expect(await links(page)).toHaveLength(1);
    });

    test('Turn on with no answer: within 10 s "The research did not switch on", Open research, the command and Try again', async ({ page }) => {
        const bridge = await researchTree(page, { clock: 'install' });
        bridge.down = true;
        await poll(page);
        await openFromMenu(page);
        const cell = ov(page).locator('.research-overview__summary .research-overview__cell.is-off');
        await pauseClock(page);
        await cell.locator('.research-overview__turn-on').click();
        await expect(cell.locator('.research-overview__turn-on')).toHaveText('Switching on…');
        await page.clock.runFor(10_100);
        const said = cell.locator('.research-overview__not-started');
        await expect(said).toHaveAttribute('role', 'alert');
        await expect(said).toContainText('The research did not switch on.');
        await expect(cell.locator('.research-overview__open-instead')).toHaveText(/Open research/);
        await expect(cell.locator('code')).toHaveText('strom live start');
        await expect(cell.getByRole('button', { name: 'Copy' })).toBeVisible();
        // Try again hands the link over once more: switching on again, the sentence gone.
        await cell.getByRole('button', { name: 'Try again' }).click();
        expect(await links(page)).toHaveLength(2);
        await expect(cell.locator('.research-overview__turn-on')).toHaveText('Switching on…');
        await expect(said).toHaveCount(0);
    });
});

test.describe('the Research overview on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a phone of 390 px: from the tree only, full width, no line about turning it on', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openResearch(page, { ged: GED, bridge: false });
        expect(await page.evaluate(() => window.Strom.UI.canOpenResearchOverview())).toBe(true);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toBeVisible();
        await expect(ov(page)).toHaveClass(/research-overview--sheet/);
        const summary = ov(page).locator('.research-overview__summary');
        await expect(summary).toContainText('From the tree only');
        await expect(summary).toContainText("The agent's work is visible on the computer with the research.");
        const [sBox, oBox] = await Promise.all([summary.boundingBox(), ov(page).boundingBox()]);
        expect(Math.round(sBox!.width)).toBe(Math.round(oBox!.width));
        await expect(ov(page).locator('.research-overview__line[data-direction="G0001"]')).toBeVisible();
        await expect(ov(page).locator('.research-overview__after-on')).toHaveCount(0);
        await expect(strip(page)).toHaveCount(0);
        // No horizontal scroll.
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        expect(await readOnly(page)).toBe(false);
    });

    test('a phone: the tree actions sheet opens it from its Research group', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openResearch(page, { ged: GED, bridge: false });
        // Its first row: the overview of the open tree's research.
        const first = await page.evaluate(async () => {
            const ui = window.Strom.UI as unknown as { treeActionGroups(id: string, source: string): Promise<{ key: string; rows: { key: string; run(): void }[] }[]> };
            const id = window.Strom.TreeManager.getActiveTreeId()!;
            const row = (await ui.treeActionGroups(id, 'more')).find(x => x.key === 'research')?.rows[0];
            row?.run();
            return row?.key;
        });
        expect(first).toBe('researchOverview');
        await expect(ov(page)).toBeVisible();
        await expect(ov(page).locator('.research-overview__summary')).toContainText('From the tree only');
    });
});

test.describe('the Research overview on a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('844×390: the state stays at the top (From the tree only), the sections scroll under it (spec 057 6f)', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openResearch(page, { ged: GED, bridge: false });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toHaveClass(/research-overview--sheet/);
        const summary = ov(page).locator('.research-overview__summary');
        await expect(summary).toBeVisible();
        await expect(summary).toContainText('From the tree only');
        await expect(summary).toHaveCSS('position', 'sticky');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
});

/**
 * Closing the overview without following (1112): only its ⤡, × or Escape
 * close it (and another view); "Stop following" in it only ends following.
 * A research panel shown beside it (an ended following's, or the one without
 * following) lay over ⤡ and took its click: a drawn overview hides it.
 */
test.describe('closing the Research overview without following', () => {
    /** The research's stream: its hello, for following started from the strip. */
    async function stream(page: Page): Promise<void> {
        await page.route(`${BRIDGE}/events*`, route => route.fulfill({
            status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'text/event-stream' },
            body: `event: hello\ndata: ${JSON.stringify({ tree: { id: UUID, name: 'Fíškovi' }, head: HEAD, links: LINKS, accepts: ACCEPTS, working: [], waiting: WAITING, queue: QUEUE, researches: DIRECTIONS })}\n\n`,
        }));
    }

    /** Followed from the overview's strip. */
    async function followFromStrip(page: Page): Promise<void> {
        await strip(page).locator('.research-overview__follow-live').click();
        await expect.poll(() => following(page), { timeout: 10000 }).toBe(true);
    }

    const panel = (page: Page) => page.locator('#live-panel');

    /** ⤡ takes the click (nothing lies over it), the overview goes and the next ask of the bridge leaves it closed. */
    async function closeStaysClosed(page: Page): Promise<void> {
        const close = ov(page).locator('.research-overview__close');
        // Looked up and hit-tested in one go: a regular ask of the bridge draws the overview anew (its ⤡ a new
        // button), so a button held from before could be detached by then.
        await expect.poll(() => page.evaluate(() => {
            const b = document.querySelector<HTMLElement>('#research-overview .research-overview__close');
            if (!b) return false;
            const r = b.getBoundingClientRect();
            return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
        })).toBe(true);
        await close.click();
        await expect(ov(page)).toHaveCount(0);
        await poll(page);
        await poll(page);
        await expect(ov(page)).toHaveCount(0);
        expect(await following(page)).toBe(false);
    }

    test('after following ended by itself: its panel hides under the overview, ⤡ closes it and it stays closed', async ({ page }) => {
        const bridge = await researchTree(page);
        await stream(page);
        await page.evaluate(() => { (globalThis as { __LIVE_GRACE_MS?: number }).__LIVE_GRACE_MS = 0; });
        await openFromMenu(page);
        await followFromStrip(page);
        // The bridge goes away: following ends, its panel says so (with Close).
        bridge.down = true;
        await page.clock.setFixedTime(new Date(NOW.getTime() + 120_000));
        await expect.poll(() => following(page), { timeout: 20000 }).toBe(false);
        await expect(panel(page)).toHaveClass(/\bended\b/);
        await expect(panel(page)).toBeVisible();
        // Back: the overview without following hides the panel (it lay over ⤡).
        bridge.down = false;
        await poll(page);
        await openFromMenu(page);
        await expect(strip(page)).toBeVisible();
        await expect(panel(page)).toBeHidden();
        await closeStaysClosed(page);
        // The ended following's panel as it was.
        await expect(panel(page)).toBeVisible();
        await expect(panel(page)).toHaveClass(/\bended\b/);
    });

    test('the research panel without following hides under the overview; ⤡ closes it, at 1440 and 1024', async ({ page }) => {
        await researchTree(page);
        for (const width of [1440, 1024]) {
            await page.setViewportSize({ width, height: 900 });
            await page.evaluate(() => window.Strom.UI.openResearchIdlePanel(window.Strom.UI.activeResearchId()!));
            await expect(panel(page)).toBeVisible();
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            await expect(ov(page)).toBeVisible();
            await expect(panel(page)).toBeHidden();
            await closeStaysClosed(page);
            await expect(panel(page)).toBeVisible();
        }
    });

    test('Escape and another view close it as ⤡ does; the next ask leaves it closed', async ({ page }) => {
        await researchTree(page);
        await openFromMenu(page);
        await page.keyboard.press('Escape');
        await expect(ov(page)).toHaveCount(0);
        await poll(page);
        await expect(ov(page)).toHaveCount(0);
        await openFromMenu(page);
        await page.locator('#view-mode-timeline').click();
        await expect(ov(page)).toHaveCount(0);
        await poll(page);
        await expect(ov(page)).toHaveCount(0);
        // The same view again changes nothing.
        await openFromMenu(page);
        await page.locator('#view-mode-timeline').click();
        await expect(ov(page)).toBeVisible();
    });

    test('"Stop following" in the overview ends following only: the overview stays, without following, and ⤡ closes it', async ({ page }) => {
        await researchTree(page);
        await stream(page);
        await openFromMenu(page);
        await followFromStrip(page);
        // Followed: another view keeps the overview.
        await page.locator('#view-mode-timeline').click();
        await expect(ov(page)).toBeVisible();
        await page.locator('#view-mode-family').click();
        await ov(page).locator('.research-overview__head .live-panel-action').click();
        expect(await following(page)).toBe(false);
        await expect(ov(page)).toBeVisible();
        await expect(ov(page).locator('.research-overview__head .live-panel-action')).toHaveCount(0);
        await expect(strip(page).locator('.research-overview__follow-live')).toHaveText('Follow live');
        expect(await readOnly(page)).toBe(false);
        await closeStaysClosed(page);
    });
});
