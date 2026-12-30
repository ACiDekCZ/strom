import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, type FakeGateway, type TunnelReply } from './device-gateway.js';
import {
    MOVE_OFFER, fakeMoves, fakeReview, moveRefusal, reviewDecidedOf, reviewItemOf, reviewProposalOf, reviewRefusal, waitingMoveOf, waitingMovedOf,
} from './research-bridge.js';

/**
 * Tasks to reconsider and a child's move on a phone's Research screen (spec 194 U4 §5, §6) through the fake gateway:
 * the leading item "Tasks to reconsider · n" after what waits, counted in "Waiting · n", with All as proposed (asked
 * under it first, then one decision through the gateway); each task's buttons (the proposal first), a decision and the
 * list changed meanwhile; a child's move offered (Move to the family …, asked under the row) and one an agent's
 * decision made (Undo, Keep); the gateway's "only on the computer" takes the buttons away with one quiet sentence; a
 * research without an agent now says so instead of the run's note; an archive and an older research show nothing
 * new. Invented data only (the Pálenští, the computer Pracovna). `STROM_SHOTS_DIR` set: screenshots go there.
 */

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pálenští ze Mlýnků';
/** The page's clock (the gateway's goes with it). */
const T = Date.parse('2026-12-17T16:00:00Z');
const PEOPLE = {
    P0001: { name: 'Josef Pálenský', span: '1840–1901' }, P0002: { name: 'Anna Pálenská', span: '1845–1910' },
    P0003: { name: 'Václav Pálenský', span: '1870–1932' }, P0004: { name: 'Jan Pálenský', span: '1838–1899' },
    P0005: { name: 'Marie Pálenská', span: '1842–1903' },
};
const MOVE_ID = `W-M-${MOVE_OFFER.hypothesis}-${MOVE_OFFER.person}`;
const MOVED_ID = `W-MV-${MOVE_OFFER.hypothesis}-${MOVE_OFFER.person}`;
const ALL_FEATURES = ['task.review', 'hypothesis.move', 'waiting.groups'];

/** Three tasks to reconsider: two with the agent's proposal (drop, keep), one without. */
function tasks(): Record<string, unknown>[] {
    return [
        reviewItemOf('T0412', 'Hledat křest Václava Pálenského v matrice Mlýnky 1868–1872', {
            persons: ['P0003'], proposal: reviewProposalOf('drop', 'Hypotéza H0012 určila otce, křest už je zapsán.') }),
        reviewItemOf('T0418', 'Ověřit sňatek Jana Pálenského a Marie', {
            persons: ['P0004'], proposal: reviewProposalOf('keep', 'Sňatek dál chybí.') }),
        reviewItemOf('T0420', 'Projít soupis poddaných Mlýnky 1850', { persons: ['P0001'] }),
    ];
}

/**
 * A research that marks tasks to reconsider and offers a child's move: the glance with the Pálenští, what waits as
 * `waiting`, the features `features`; `status` changes GET status (e.g. its accepts).
 */
function research(gw: FakeGateway, o: { waiting?: Record<string, unknown>[]; features?: string[]; status?: (body: Record<string, unknown>) => Record<string, unknown>; archive?: boolean } = {}): void {
    gw.trees = [{ id: TREE, name: NAME, archive: !!o.archive }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.features = o.features ?? ALL_FEATURES;
    gw.review = fakeReview(tasks());
    gw.moves = fakeMoves();
    gw.waiting = o.waiting ?? [waitingMoveOf()];
    gw.glance = () => fakeGlance({ id: TREE, name: NAME }, {
        people: PEOPLE,
        ...(o.archive ? { tree: { id: TREE, name: NAME, lang: 'cs', state: 'archive', kind: 'research', persons: 5, families: 2 } } : {}),
    });
    gw.onTunnel = (req, device): TunnelReply | undefined => {
        if (req.p === 'status' && req.m === 'GET' && o.status) {
            const features = ['device.gateway', 'glance', ...gw.features];
            const body = { ok: true, features, tree: { id: TREE, name: NAME },
                device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair', 'hypothesis.decide'], others: 0 } };
            return { s: 200, body: o.status(body) };
        }
        return undefined;
    };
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
    await page.screenshot({ path: join(dir, `${name}.png`), fullPage: true });
}

const screen = (page: Page) => page.locator('#phone-research');
const waitSec = (page: Page) => screen(page).locator('.phone-sec[data-sec="waiting"]');
const waitRow = (page: Page, id: string) => waitSec(page).locator(`.phone-wait[data-id="${id}"]`);
const lead = (page: Page) => waitRow(page, 'review');
const acts = (row: ReturnType<Page['locator']>) => row.locator('.phone-wait__acts button');
const toast = (page: Page) => page.locator('.toast').last();
const bodyOf = (b: unknown): unknown => (typeof b === 'string' ? JSON.parse(b) : b);

/** Paired on a phone: the Research screen, the start screen gone. */
async function pairedOnScreen(page: Page, gw: FakeGateway): Promise<void> {
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(screen(page)).toBeVisible({ timeout: 15000 });
}

let gw: FakeGateway;
test.beforeEach(async ({ page }) => {
    gw = await startDeviceGateway();
    await page.clock.setFixedTime(T);
    gw.clockOffsetMs = T - Date.now();
    await page.setViewportSize({ width: 390, height: 844 });
    await seeds(page);
});
test.afterEach(async () => {
    await gw.close();
});

test.describe('Tasks to reconsider on a phone (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    test('the leading item after what waits, counted in Waiting; its tasks with the proposal first; no marks', async ({ page }) => {
        research(gw);
        await pairedOnScreen(page, gw);
        await expect(waitSec(page).locator('.phone-sec__title')).toHaveText('Waiting · 4');
        const ids = await waitSec(page).locator('.phone-wait').evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.id));
        expect(ids).toEqual([MOVE_ID, 'review', 'T0412', 'T0418', 'T0420']);
        await expect(lead(page).locator('.phone-wait__tag')).toHaveText('To reconsider');
        await expect(lead(page).locator('.phone-wait__text')).toHaveText('Tasks to reconsider · 3');
        await expect(lead(page).locator('.phone-wait__meta')).toHaveText("2 with the agent's proposal · Hypothesis H0012 decided: B");
        await expect(lead(page).locator('.rvw-prun')).toHaveText('Reconsidering with the agent works on the computer with the research.');
        await expect(lead(page).locator('.rvw-agentless')).toBeHidden();
        await expect(acts(lead(page))).toHaveText(['All as proposed']);
        const t412 = waitRow(page, 'T0412');
        await expect(t412.locator('.phone-wait__person')).toHaveText('Václav Pálenský');
        await expect(t412.locator('.phone-wait__code')).toHaveText('T0412');
        await expect(t412.locator('.rvw-pchange')).toHaveText('Since created: hypothesis H0012 decided: B');
        await expect(t412.locator('.rvw-pprop')).toContainText('Hypotéza H0012 určila otce');
        await expect(acts(t412)).toHaveText(['Drop', 'Keep']);
        await expect(t412.locator('.phone-wait__btn').first()).toHaveClass(/is-outline/);
        await expect(acts(waitRow(page, 'T0418'))).toHaveText(['Keep', 'Drop']);
        await expect(waitRow(page, 'T0420').locator('.rvw-pprop')).toHaveText('No proposal – decide now.');
        // Through the gateway as the queue's state: no mark, no AI badge.
        await expect(waitSec(page).locator('.ai-badge, .research-open-mark, [class*="mark"]')).toHaveCount(0);
        await shot(page, 'review-phone-390');
    });

    test('where the agent decides (task.review.agent): only the tasks that wait for a person, counted so; one it is not sure of says it', async ({ page }) => {
        research(gw, { features: [...ALL_FEATURES, 'task.review.agent'] });
        const items = tasks();
        (items[0]!.review as { proposal: Record<string, unknown> }).proposal.unsure = true;
        gw.review = fakeReview(items, { decides: 'agent', decided: [] });
        await pairedOnScreen(page, gw);
        // T0420 has no proposal: the agent's next run decides it.
        await expect(waitSec(page).locator('.phone-sec__title')).toHaveText('Waiting · 3');
        await expect(lead(page).locator('.phone-wait__text')).toHaveText('Tasks to reconsider · 2');
        await expect(waitRow(page, 'T0412')).toContainText('The agent is not sure:');
        await expect(waitRow(page, 'T0418')).toBeVisible();
        await expect(waitRow(page, 'T0420')).toHaveCount(0);
    });

    test('All as proposed: asked under the leading item, Apply sends one decision of the tasks with a proposal; they go, the toast says it', async ({ page }) => {
        research(gw, { waiting: [] });
        await pairedOnScreen(page, gw);
        await lead(page).getByRole('button', { name: 'All as proposed' }).click();
        await expect(lead(page).locator('.rvw-pask')).toHaveText('Apply the proposals for 2 tasks? 1× drop · 1× keep · Skipped: 1.');
        await expect(acts(lead(page))).toHaveText(['Apply', 'Cancel']);
        await expect(lead(page).getByRole('button', { name: 'Apply' })).toBeFocused();
        await lead(page).getByRole('button', { name: 'Cancel' }).click();
        await expect(lead(page).locator('.rvw-pask')).toBeHidden();
        expect(gw.review!.posts).toEqual([]);
        await lead(page).getByRole('button', { name: 'All as proposed' }).click();
        await lead(page).getByRole('button', { name: 'Apply' }).click();
        await expect(toast(page)).toHaveText('Done as proposed: 2 tasks.');
        expect(gw.review!.posts).toEqual([{ do: 'proposal', tasks: ['T0412', 'T0418'], expect: '00000000000000a1' }]);
        await expect(waitRow(page, 'T0412')).toHaveCount(0);
        await expect(waitRow(page, 'T0418')).toHaveCount(0);
        await expect(lead(page).locator('.phone-wait__text')).toHaveText('Tasks to reconsider · 1');
        await expect(waitSec(page).locator('.phone-sec__title')).toHaveText('Waiting · 1');
        // Nothing left with a proposal: no All as proposed.
        await expect(acts(lead(page))).toHaveCount(0);
    });

    test('a task\'s row: the list changed meanwhile says so at the row; Drop again sends it, the row goes with its toast', async ({ page }) => {
        research(gw, { waiting: [] });
        gw.review!.replies.push(reviewRefusal(409, 'review.changed', { rev: '00000000000000a1' }));
        await pairedOnScreen(page, gw);
        const row = waitRow(page, 'T0412');
        await row.getByRole('button', { name: 'Drop' }).click();
        await expect(row.locator('.phone-wait__problem')).toHaveText('The list changed meanwhile – loaded again.');
        await row.getByRole('button', { name: 'Drop' }).click();
        await expect(toast(page)).toHaveText('Task T0412 dropped.');
        await expect(row).toHaveCount(0);
        expect(gw.review!.posts).toEqual([
            { do: 'proposal', tasks: ['T0412'], expect: '00000000000000a1' }, { do: 'proposal', tasks: ['T0412'], expect: '00000000000000a1' }]);
        await expect(lead(page).locator('.phone-wait__text')).toHaveText('Tasks to reconsider · 2');
    });

    test('the gateway refuses a decision (403 device.computer-only): the quiet sentence, the buttons go', async ({ page }) => {
        research(gw, { waiting: [] });
        gw.review!.replies.push(reviewRefusal(403, 'device.computer-only', { action: 'review' }));
        await pairedOnScreen(page, gw);
        const row = waitRow(page, 'T0418');
        await row.getByRole('button', { name: 'Keep' }).click();
        await expect(row.locator('.phone-wait__problem')).toHaveText('This works only on the computer with the research.');
        await expect(waitSec(page).locator('.rvw-prow .phone-wait__btn, .rvw-plead .phone-wait__btn')).toHaveCount(0);
        // The tasks stay to be read.
        await expect(waitSec(page).locator('.rvw-prow')).toHaveCount(3);
    });

    test('a research without an agent now: the sentence instead of the run\'s note; the decisions stay', async ({ page }) => {
        research(gw, { waiting: [], status: body => ({ ...body, accepts: { mode: 'agent', agentHere: false } }) });
        await pairedOnScreen(page, gw);
        await expect(lead(page).locator('.rvw-agentless')).toHaveText('Reconsider with the agent: this research has no agent now (an agent is to be chosen).');
        await expect(lead(page).locator('.rvw-prun')).toBeHidden();
        await expect(acts(lead(page))).toHaveText(['All as proposed']);
    });

    test('an archive: no tasks to reconsider, a move\'s item without its buttons', async ({ page }) => {
        research(gw, { archive: true });
        await pairedOnScreen(page, gw);
        await expect(waitRow(page, MOVE_ID)).toBeVisible();
        await expect(lead(page)).toHaveCount(0);
        await expect(waitSec(page).locator('.rvw-prow')).toHaveCount(0);
        await expect(waitRow(page, MOVE_ID).locator('.phone-wait__btn')).toHaveCount(0);
    });

    /** 45 tasks the agent decided, the newest first; the first can be taken back. */
    const decidedTasks = (): Record<string, unknown>[] => Array.from({ length: 45 }, (_, i) => reviewDecidedOf(`T${500 + i}`,
        i === 30 ? 'Projít sčítání Lhotka 1880' : `Hledat zápis ${i + 1} v matrice Mlýnky`, i % 3 === 0 ? 'dropped' : 'kept', `Důvod ${i + 1}`,
        { at: new Date(T - (i + 1) * 3_600_000).toISOString(), ...(i < 2 ? { undo: `rv-mq3k2a-${1000 + i}` } : {}), ...(i === 0 ? { persons: ['P0003'] } : {}) }));
    const DECIDED = [...ALL_FEATURES, 'task.review.agent', 'task.review.decided'];
    const decidedRowOf = (page: Page) => waitSec(page).locator('[data-act="decided-open"]');
    const sheet = (page: Page) => page.locator('#phone-decided');

    test('all the agent decided (task.review.decided, B097): how many under what waits, searched and narrowed by the research, twenty more at a time', async ({ page }) => {
        research(gw, { features: DECIDED });
        gw.review = fakeReview(tasks(), { decides: 'agent', decided: decidedTasks(), paged: { asked: [] } });
        await pairedOnScreen(page, gw);
        await expect(decidedRowOf(page)).toHaveText('Decided by the agent · 45');
        // None of them waits: the section counts as before, and nothing of the list is read yet.
        await expect(waitSec(page).locator('.phone-sec__title')).toHaveText('Waiting · 3');
        expect(gw.review.paged!.asked).toEqual([]);
        await decidedRowOf(page).click();
        const rows = sheet(page).locator('.phone-wait');
        await expect(rows).toHaveCount(20);
        await expect(rows.first()).toContainText('Václav Pálenský');
        await expect(rows.first().locator('.phone-wait__tag')).toHaveText('dropped');
        await shot(page, 'decided-phone-390');
        await sheet(page).getByRole('button', { name: '20 more ›' }).click();
        await expect(rows).toHaveCount(40);
        await sheet(page).getByRole('button', { name: '5 more ›' }).click();
        await expect(rows).toHaveCount(45);
        await expect(sheet(page).locator('.phone-decided__foot button')).toHaveCount(0);
        // The switches, then the search: both asked of the research.
        await sheet(page).locator('[data-did="dropped"]').click();
        await expect(sheet(page).locator('[data-did="dropped"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(rows).toHaveCount(15);
        await sheet(page).locator('[data-did="all"]').click();
        await sheet(page).getByRole('searchbox').fill('lhotka');
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('Projít sčítání Lhotka 1880');
        await expect(sheet(page).locator('.research-overview__search-status')).toHaveText('Found 1 of 45');
        expect(gw.review.paged!.asked.at(-1)).toBe('count=20&q=lhotka');
        await sheet(page).getByRole('searchbox').fill('nikde');
        await expect(sheet(page).locator('.phone-decided__foot')).toHaveText('No decision matches.');
        await sheet(page).getByRole('button', { name: 'Close' }).click();
        await expect(sheet(page)).toHaveCount(0);
        await expect(decidedRowOf(page)).toBeFocused();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });

    test('Undo of what the agent decided goes through the gateway without a mark; one too late loses its Undo, one refused says why', async ({ page }) => {
        research(gw, { features: DECIDED });
        gw.review = fakeReview(tasks(), { decides: 'agent', decided: decidedTasks(), paged: { asked: [] } });
        await pairedOnScreen(page, gw);
        await decidedRowOf(page).click();
        const row = (id: string) => sheet(page).locator(`.phone-wait[data-id="${id}"]`);
        await expect(sheet(page).locator('.phone-wait__acts button')).toHaveCount(2);
        await expect(sheet(page).locator('.ai-badge, .research-open-mark')).toHaveCount(0);
        gw.review.replies.push(reviewRefusal(503, 'research.busy'));
        await row('T501').getByRole('button', { name: 'Undo: T501' }).click();
        await expect(row('T501').locator('.phone-wait__problem')).toBeVisible();
        await row('T500').getByRole('button', { name: 'Undo: T500' }).click();
        await expect(row('T500')).toHaveCount(0);
        await expect(toast(page)).toHaveText("The agent's decision on task T500 was taken back; it awaits a person's decision.");
        expect(gw.review.undos.at(-1)).toEqual({ undo: 'rv-mq3k2a-1000' });
        gw.review.undoLate = true;
        await row('T501').getByRole('button', { name: 'Undo: T501' }).click();
        await expect(row('T501').locator('.phone-wait__acts')).toHaveCount(0);
        await expect(row('T501')).toContainText('Undo is no longer possible');
    });

    test('nothing marked and nothing waiting: the list is still there, its count read from it; not asked of an older research', async ({ page }) => {
        research(gw, { features: DECIDED, waiting: [] });
        gw.review = fakeReview([], { decides: 'agent', decided: decidedTasks(), paged: { asked: [] } });
        const glance = gw.glance as () => Record<string, unknown>;
        // As the research says it: without a marked task and a run the glance has no `review`.
        gw.glance = () => ({ ...glance(), review: undefined });
        await pairedOnScreen(page, gw);
        await expect(waitSec(page)).toHaveClass(/is-none/);
        await expect(decidedRowOf(page)).toHaveText('Decided by the agent · 45');
        await decidedRowOf(page).click();
        await expect(sheet(page).locator('.phone-wait')).toHaveCount(20);
        await page.keyboard.press('Escape');
        await expect(sheet(page)).toHaveCount(0);
        gw.features = [...ALL_FEATURES, 'task.review.agent'];
        gw.review.paged!.asked.length = 0;
        await page.reload();
        await expect(screen(page)).toBeVisible({ timeout: 15000 });
        await expect(waitSec(page).locator('.phone-sec__quiet')).toBeVisible();
        await expect(decidedRowOf(page)).toHaveCount(0);
        expect(gw.review.paged!.asked).toEqual([]);
    });

    test('an older research (no task.review, no hypothesis.move): nothing new; the move\'s item as the research says it', async ({ page }) => {
        research(gw, { features: [] });
        await pairedOnScreen(page, gw);
        await expect(waitSec(page).locator('.phone-sec__title')).toHaveText('Waiting · 1');
        await expect(lead(page)).toHaveCount(0);
        await expect(waitSec(page).locator('.rvw-prow')).toHaveCount(0);
        const row = waitRow(page, MOVE_ID);
        await expect(row.locator('.phone-wait__text')).toHaveText(String(waitingMoveOf().what));
        await expect(row.locator('.phone-wait__btn')).toHaveCount(0);
        expect(gw.tunnelled.filter(r => r.p === 'status/waiting')).toEqual([]);
    });
});

test.describe('A child\'s move on a phone (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    test('offered: the sentence, Move to the family … asked under the row (Move focused), Move sends it; the row goes, the toast says the tree', async ({ page }) => {
        research(gw, { features: ['hypothesis.move', 'waiting.groups'] });
        await pairedOnScreen(page, gw);
        const row = waitRow(page, MOVE_ID);
        await expect(row.locator('.phone-wait__tag').first()).toHaveText('Hypothesis');
        await expect(row.locator('.phone-wait__text')).toHaveText('Move Václav Pálenský as hypothesis H0012 – B says');
        await expect(row.locator('.phone-wait__meta')).toContainText('Now: a child of the family Josef Pálenský + Anna Pálenská');
        await expect(row.locator('.phone-wait__note')).toHaveText('By B: a child of the family Jan Pálenský + Marie Pálenská');
        await expect(acts(row)).toHaveText(['Move to the family Jan Pálenský + Marie Pálenská', 'Leave']);
        await expect(row).toHaveClass(/mvc-pitem/);
        await shot(page, 'move-phone-390');
        await row.getByRole('button', { name: 'Move to the family Jan Pálenský + Marie Pálenská' }).click();
        await expect(row.locator('.phone-wait__note')).toHaveText('Václav Pálenský stops being a child of the family Josef Pálenský + Anna Pálenská and becomes '
            + 'a child of the family Jan Pálenský + Marie Pálenská. Undone by reopening hypothesis H0012.');
        await expect(row.getByRole('button', { name: 'Move', exact: true })).toBeFocused();
        await row.getByRole('button', { name: 'Cancel' }).click();
        await expect(acts(row)).toHaveText(['Move to the family Jan Pálenský + Marie Pálenská', 'Leave']);
        expect(gw.moves!.asks).toEqual([]);
        await row.getByRole('button', { name: 'Move to the family Jan Pálenský + Marie Pálenská' }).click();
        await row.getByRole('button', { name: 'Move', exact: true }).click();
        await expect(toast(page)).toHaveText('In the tree now: Václav Pálenský as a child of the family Jan Pálenský + Marie Pálenská.');
        await expect(row).toHaveCount(0);
        expect(gw.moves!.asks.map(a => ({ h: a.hypothesis, b: bodyOf(a.body) }))).toEqual([
            { h: 'H0012', b: { person: 'P0003', from: 'F0001', to: 'F0002', do: 'move' } }]);
    });

    test('a refused move says why at the row (the version\'s family is the child\'s own ancestor); Leave sends keep, the row goes', async ({ page }) => {
        research(gw, { features: ['hypothesis.move', 'waiting.groups'] });
        gw.moves!.replies.push(moveRefusal('move.refused', 'family.own-ancestor'));
        await pairedOnScreen(page, gw);
        const row = waitRow(page, MOVE_ID);
        await row.getByRole('button', { name: /^Move to the family/ }).click();
        await row.getByRole('button', { name: 'Move', exact: true }).click();
        await expect(row.locator('.phone-wait__problem')).toHaveText(/^Not moved: /);
        await row.getByRole('button', { name: 'Leave' }).click();
        await expect(row).toHaveCount(0);
        expect(gw.moves!.asks.map(a => (bodyOf(a.body) as { do: string }).do)).toEqual(['move', 'keep']);
    });

    test('done by an agent\'s decision: Undo sends undo, the toast says the child is back; Keep sends keep, the row goes', async ({ page }) => {
        research(gw, { features: ['hypothesis.move', 'waiting.groups'], waiting: [waitingMovedOf(), waitingMovedOf({ ...MOVE_OFFER, hypothesis: 'H0013' })] });
        await pairedOnScreen(page, gw);
        const row = waitRow(page, MOVED_ID);
        await expect(row.locator('.phone-wait__text')).toHaveText('Moved as hypothesis H0012 – B says: Václav Pálenský');
        await expect(row.locator('.phone-wait__meta')).toContainText('Before: a child of the family Josef Pálenský + Anna Pálenská');
        await expect(row.locator('.phone-wait__note')).toHaveText('Now: a child of the family Jan Pálenský + Marie Pálenská');
        await expect(acts(row)).toHaveText(['Undo', 'Keep']);
        await row.getByRole('button', { name: 'Undo' }).click();
        await expect(toast(page)).toHaveText('In the tree now: Václav Pálenský back in the family Josef Pálenský + Anna Pálenská.');
        await expect(row).toHaveCount(0);
        const other = waitRow(page, 'W-MV-H0013-P0003');
        await other.getByRole('button', { name: 'Keep' }).click();
        await expect(other).toHaveCount(0);
        expect(gw.moves!.asks.map(a => ({ h: a.hypothesis, do: (bodyOf(a.body) as { do: string }).do }))).toEqual([
            { h: 'H0012', do: 'undo' }, { h: 'H0013', do: 'keep' }]);
    });

    test('the gateway refuses a move (403 device.computer-only): "This works only on the computer with the research.", the buttons go', async ({ page }) => {
        research(gw, { features: ['hypothesis.move', 'waiting.groups'] });
        gw.moves!.replies.push({ status: 403, body: { code: 'device.computer-only', action: 'hypothesis.move', error: 'only on the computer' } });
        await pairedOnScreen(page, gw);
        const row = waitRow(page, MOVE_ID);
        await row.getByRole('button', { name: 'Leave' }).click();
        await expect(row.locator('.phone-wait__problem')).toHaveText('This works only on the computer with the research.');
        await expect(row.locator('.phone-wait__btn')).toHaveCount(0);
        await expect(row.locator('.phone-wait__text')).toHaveText('Move Václav Pálenský as hypothesis H0012 – B says');
    });
});

test.describe('Images waiting for a person\'s hand on a phone (spec 156 K3.4)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });
    const key = 'permit:a.archiv.example';
    const archives = [{ host: 'a.archiv.example', title: 'Archiv A ve Smyšlenově' }];
    const browser = (fix: boolean) => ({ state: 'ready', archives: [{ ...archives[0], permitted: false }], ...(fix ? { fix: { kind: 'permit', archives, images: 2, tasks: 1, key } } : {}) });
    const box = (page: Page) => screen(page).locator('.phone-browser-fix');

    test('the text and that it is set up on a computer, no link; Hide and Show again go to the research', async ({ page }) => {
        research(gw, { features: ['waiting.groups', 'browser.state', 'browser.fix'] });
        gw.statusExtra = { browser: browser(true) };
        await pairedOnScreen(page, gw);
        await expect(box(page).locator('.phone-browser-fix__text')).toHaveText('Archiv A ve Smyšlenově: images wait to be saved by hand (2 images, 1 task). The agent would save them itself with the permission “through the browser” for this archive.');
        await expect(box(page).locator('.phone-browser-fix__hint')).toHaveText('The extension and permissions are set up on a computer.');
        await expect(box(page).locator('a')).toHaveCount(0);
        const hide = box(page).getByRole('button', { name: 'Hide' });
        expect((await hide.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await hide.click();
        await expect(box(page)).toHaveCount(0);
        await toast(page).getByRole('button', { name: 'Show again' }).click();
        await expect(box(page)).toHaveCount(1);
        const asked = gw.tunnelled.filter(r => r.p === 'browser/fix').map(r => bodyOf(r.b));
        expect(asked).toEqual([{ key }, { do: 'show' }]);
    });

    test('no step (Codex), or an older research: nothing', async ({ page }) => {
        research(gw, { features: ['waiting.groups', 'browser.state'] });
        gw.statusExtra = { browser: browser(true) };
        await pairedOnScreen(page, gw);
        await expect(waitRow(page, MOVE_ID)).toBeVisible();
        await expect(box(page)).toHaveCount(0);
        gw.features = ['waiting.groups', 'browser.state', 'browser.fix'];
        gw.statusExtra = { browser: browser(false) };
        await page.reload();
        await expect(waitRow(page, MOVE_ID)).toBeVisible({ timeout: 15000 });
        await expect(box(page)).toHaveCount(0);
    });
});
