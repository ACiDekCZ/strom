import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    fakeBridge, fakeHistory171, fakeHistoryReply, historyGed, historyQueue, openResearch, poll,
    HISTORY_MANAGER2_FEATURES, HISTORY_R1_FEATURES, LONG_REGION, UUID, HEAD, FakeBridge, FakeHistory,
} from './research-bridge.js';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * History manager 2, the tasks of history (spec 171 U4 §3, §4): a row's task in its state (T-number opening the
 * research's Queue, +n), the header's summary, a detail's Tasks in the queue; the way back from the Queue
 * ("History: Moravia ›"); the ⋯ by the task's state (First, Back to its usual place, Park › with a date and a
 * reason, Back to the queue, Cancel task… confirmed, the running task's sentence), Plan of a region at once with
 * its toast and Undo, a place planned in its confirmation without the terminal (First as a box), Search again of
 * a place done with `redo`, refusals as one sentence; a device without Plan (its sentence) but with the order and
 * parking; an older research as before. The look in German at four sizes, light and dark. Invented data.
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment'];
/** The page's clock for the dates of parking (not midnight UTC). */
const T = new Date('2026-12-06T10:30:00Z');

async function setup(page: Page, opts: { history?: FakeHistory; features?: string[]; width?: number; height?: number; lang?: string; theme?: string; clock?: boolean } = {}):
    Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    if (opts.clock) await page.clock.setFixedTime(T);
    if (opts.width) await page.setViewportSize({ width: opts.width, height: opts.height ?? 844 });
    const history = opts.history ?? fakeHistory171();
    const ged = historyGed();
    const bridge = await fakeBridge(page, { features: opts.features ?? HISTORY_MANAGER2_FEATURES, history, treeGed: ged, links: LINKS });
    await openResearch(page, { ged });
    if (opts.lang || opts.theme) {
        await page.evaluate(({ lang, theme }) => {
            if (lang) window.Strom.UI.setLanguage(lang as never);
            if (theme) window.Strom.SettingsManager.setTheme(theme as never);
        }, { lang: opts.lang, theme: opts.theme });
    }
    await poll(page);
    await expect.poll(() => history.reads).toBeGreaterThan(0);
    return { bridge, history };
}

const modal = (page: Page) => page.locator('#history-modal');
const regionRow = (page: Page, key: string) => modal(page).locator(`.hm-region[data-key="${key}"]`);
const allPlace = (page: Page, key: string) => modal(page).locator(`.hm-group[data-group="all"] .hm-place[data-place="${key}"]`);
const menu = (page: Page) => page.locator('.pm-lifeline-hmenu.hm-menu');
const menuScopes = (page: Page) => menu(page).locator('[data-scope]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.scope ?? ''));
const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text });
const confirmModal = (page: Page) => page.locator('#confirmation-modal');
const placeDialog = (page: Page) => page.locator('#history-place-modal');

async function openManager(page: Page, opts: { tab?: string; region?: string; site?: string } = {}): Promise<void> {
    await page.evaluate((o) => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage(o), opts);
    await expect(modal(page)).toBeVisible();
    await expect(modal(page).locator('.hm-state-text').first()).not.toHaveText(/Loading|Lädt|Načítá/);
}

async function openMenu(page: Page, key: string): Promise<void> {
    await regionRow(page, key).locator('.hm-dots').click();
    await expect(menu(page)).toBeVisible();
}

test.describe('the tasks of history in the manager (spec 171 §3)', () => {
    test('rows say their task in the state; the header sums them; a done region has its task line; a cancelled one offers Plan', async ({ page }) => {
        await setup(page);
        await openManager(page);
        await expect(modal(page).locator('.hm-queue-summary')).toHaveText('9 history tasks queued · 1 running');
        await expect(regionRow(page, 'cz-moravia').locator('.hm-r-state')).toContainText('First');
        await expect(regionRow(page, 'cz-moravia').locator('.hm-task-id')).toHaveText('T0202');
        await expect(regionRow(page, 'at-lower-austria').locator('.hm-r-state')).toContainText(/3rd in line/);
        await expect(regionRow(page, 'xx-mytinsko').locator('.hm-r-state')).toContainText(/Parked until/);
        // Bohemia done: its years without events as the task's line.
        await expect(regionRow(page, 'cz-bohemia').locator('.hm-r-task .hm-task-id')).toHaveText('T0204');
        // Belovrsko: the task a person cancelled, Plan with the AI badge.
        await expect(regionRow(page, 'xx-belovrsko').locator('.hm-r-state')).toContainText('Task cancelled');
        await expect(regionRow(page, 'xx-belovrsko').locator('.hm-r-plan .research-ai-badge')).toHaveCount(1);
    });

    test('the T-number opens the research\'s Queue; "History: Moravia ›" there opens the region\'s detail', async ({ page }) => {
        await setup(page);
        await openManager(page);
        await regionRow(page, 'cz-moravia').locator('.hm-task-id').click();
        await expect(modal(page)).toBeHidden();
        const row = page.locator('#research-overview .live-queue-row[data-task="T0202"]');
        await expect(row).toBeVisible();
        const back = row.locator('.live-queue-hist');
        await expect(back).toHaveText(/Moravia/);
        await back.click();
        await expect(modal(page)).toBeVisible();
        await expect(modal(page)).toHaveClass(/is-detail/);
        await expect(modal(page).locator('.hm-detail-name')).toHaveText('Moravia');
        await expect(modal(page).locator('.hm-tasks .hm-task-row[data-task="T0202"]')).toBeVisible();
    });
});

test.describe('a read that brings the same history (CI flake :397, 3.37.0)', () => {
    test('the rows stay as drawn; a read with a change draws them again', async ({ page }) => {
        const { history } = await setup(page);
        await openManager(page);
        const read = () => page.evaluate(uuid => (window.Strom.UI as unknown as { readBridgeHistory(r: string): Promise<void> }).readBridgeHistory(uuid), UUID);
        const mark = () => regionRow(page, 'cz-moravia').evaluate((el) => { (el as HTMLElement & { __kept?: boolean }).__kept = true; });
        const kept = () => regionRow(page, 'cz-moravia').evaluate(el => (el as HTMLElement & { __kept?: boolean }).__kept === true);
        // The fresh read of the opening done, the row marked; the same history read again: the same row, not a copy.
        await expect.poll(async () => { await read(); return history.reads; }).toBeGreaterThan(1);
        await mark();
        const before = history.reads;
        await read();
        expect(history.reads).toBe(before + 1);
        expect(await kept()).toBe(true);
        // A changed history (one more event) is drawn.
        const first = history.payload.events[0] as Record<string, unknown>;
        history.payload.events = [...history.payload.events, { ...first, id: 'E901', from: 1901 }];
        await read();
        await expect.poll(kept).toBe(false);
    });
});

test.describe('the ⋯ by the task\'s state (spec 171 §4)', () => {
    test('open, own next, parked, running, cancelled: each its own items', async ({ page }) => {
        await setup(page);
        await openManager(page);
        await openMenu(page, 'at-lower-austria');
        expect(await menuScopes(page)).toEqual(['taskNext', 'taskPark', 'taskCancel', 'hideAll', 'skip']);
        await expect(menu(page).locator('[data-scope="skip"] .pm-lifeline-hmenu-hint')).toHaveText(/not searched here at all/);
        await expect(menu(page).locator('[data-scope="taskCancel"] .pm-lifeline-hmenu-hint')).toHaveText(/can be planned again/);
        // Only Plan has a mark.
        await expect(menu(page).locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await openMenu(page, 'cz-moravia');
        expect(await menuScopes(page)).toEqual(expect.arrayContaining(['taskDefault', 'taskPark', 'taskCancel']));
        await page.keyboard.press('Escape');
        await openMenu(page, 'xx-mytinsko');
        expect((await menuScopes(page)).slice(0, 2)).toEqual(['taskWake', 'taskCancel']);
        await page.keyboard.press('Escape');
        await openMenu(page, 'cz-silesia');
        await expect(menu(page).locator('.hd-menu-note')).toHaveText(/The task is running/);
        expect(await menuScopes(page)).not.toContain('taskCancel');
        await page.keyboard.press('Escape');
        await openMenu(page, 'xx-belovrsko');
        expect((await menuScopes(page)).slice(0, 2)).toEqual(['plan', 'planFirst']);
        await expect(menu(page).locator('.research-ai-badge')).toHaveCount(2);
    });

    test('Park › for a week with a reason; First; a task started meanwhile said at the row', async ({ page }) => {
        const { history } = await setup(page, { clock: true });
        await openManager(page);
        await openMenu(page, 'at-lower-austria');
        await menu(page).locator('[data-scope="taskPark"]').click();
        await expect(menu(page).locator('.hd-menu-back')).toBeVisible();
        await expect(menu(page).locator('[data-scope="park:7"]')).toContainText('For a week');
        await menu(page).locator('[data-menu="reason"]').fill('The archive answers in spring.');
        await menu(page).locator('[data-scope="park:7"]').click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0203', body: { do: 'park', until: '2026-12-13', reason: 'The archive answers in spring.' } });
        await expect(toast(page, /Task T0203 is parked until/)).toBeVisible();
        await expect(regionRow(page, 'at-lower-austria').locator('.hm-r-state')).toContainText(/Parked until/);

        await openMenu(page, 'cz-bohemia');
        await menu(page).locator('[data-scope="taskNext"]').click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0204', body: { do: 'next' } });
        await expect(toast(page, 'Task T0204 goes first.')).toBeVisible();

        history.queueReply = { status: 409, body: { error: 'queue.doing', code: 'queue.doing' } };
        await openMenu(page, 'cz-moravia');
        await menu(page).locator('[data-scope="taskDefault"]').click();
        await expect(modal(page).locator('.hm-row-note.is-error')).toHaveText('Task T0202 has started meanwhile.');
    });

    test('Cancel task… asks (Keep the task · Cancel task, not red); cancelled the region offers Plan again', async ({ page }) => {
        const { history } = await setup(page);
        await openManager(page);
        await openMenu(page, 'cz-moravia');
        await menu(page).locator('[data-scope="taskCancel"]').click();
        await expect(confirmModal(page)).toBeVisible();
        await expect(confirmModal(page).locator('#confirm-title')).toHaveText('Cancel task T0202?');
        await expect(confirmModal(page).locator('#confirm-message')).toContainText('"Do not search for this tree"');
        const go = confirmModal(page).locator('#confirm-buttons button', { hasText: 'Cancel task' });
        await expect(go).not.toHaveClass(/danger/);
        await confirmModal(page).locator('#confirm-buttons button', { hasText: 'Keep the task' }).click();
        await expect(confirmModal(page)).toBeHidden();
        expect(history.queueWrites ?? []).toEqual([]);

        await openMenu(page, 'cz-moravia');
        await menu(page).locator('[data-scope="taskCancel"]').click();
        await go.click();
        await expect.poll(() => history.queueWrites?.at(-1)?.body.do).toBe('drop');
        await expect(toast(page, 'Task T0202 is cancelled.')).toBeVisible();
        await expect(regionRow(page, 'cz-moravia').locator('.hm-r-state')).toContainText('Task cancelled');
        await expect(regionRow(page, 'cz-moravia').locator('.hm-r-plan')).toBeVisible();
    });

    test('Plan of a region: at once, the task in a toast, Undo cancels it; a refusal is one sentence', async ({ page }) => {
        const { history } = await setup(page);
        history.planRefuse = { 'cz-moravia': { status: 409, code: 'history.nobody' } };
        await openManager(page);
        await regionRow(page, 'xx-belovrsko').locator('.hm-r-plan').click();
        await expect.poll(() => history.writes.plan.at(-1)).toEqual({ region: 'xx-belovrsko' });
        const t = toast(page, /The history of Belovrsko is planned · T0901/);
        await expect(t).toBeVisible();
        await expect(regionRow(page, 'xx-belovrsko').locator('.hm-task-id')).toHaveText('T0901');
        await t.locator('button', { hasText: 'Undo' }).click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0901', body: { do: 'drop' } });

        // The first plan through the menu: `first`.
        await openMenu(page, 'xx-belovrsko');
        await menu(page).locator('[data-scope="planFirst"]').click();
        await expect.poll(() => history.writes.plan.at(-1)).toEqual({ region: 'xx-belovrsko', first: true });

        // Refused: nobody of the tree lived there.
        await openMenu(page, 'cz-moravia');
        await menu(page).locator('[data-scope="taskCancel"]').click();
        await confirmModal(page).locator('#confirm-buttons button', { hasText: 'Cancel task' }).click();
        await expect(regionRow(page, 'cz-moravia').locator('.hm-r-plan')).toBeVisible();
        await regionRow(page, 'cz-moravia').locator('.hm-r-plan').click();
        await expect(modal(page).locator('.hm-row-note.is-error')).toHaveText(/Nobody of the tree lived there/);
    });

    test('a detail\'s tasks: their ⋯ and Park from a place\'s own task', async ({ page }) => {
        const { history } = await setup(page, { clock: true });
        await openManager(page);
        // Mýtinsko has no events yet: its detail from the Queue's way back.
        await openManager(page, { region: 'xx-mytinsko' });
        const row = modal(page).locator('.hm-tasks .hm-task-row[data-task="T0209"]');
        await expect(row).toContainText('“The archive is closed until January.”');
        await row.locator('.hm-dots').click();
        await menu(page).locator('[data-scope="taskWake"]').click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0209', body: { do: 'wake' } });
        await expect(toast(page, 'Task T0209 is back in the queue.')).toBeVisible();

        // Kutná Hora's own history (T0207): its actions under its line; Park opens the dates.
        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ site: 'Kutná Hora' }));
        await expect(modal(page).locator('.hm-detail-place .hm-task-id')).toHaveText('T0207');
        await modal(page).locator('[data-hm="taskAct"][data-act="taskPark"]').click();
        await expect(menu(page).locator('.hd-menu-back')).toHaveCount(0);
        await menu(page).locator('[data-scope="park:0"]').click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0207', body: { do: 'park' } });
    });
});

test.describe('a place planned in its confirmation (spec 171 §4)', () => {
    test('Plan (AI) without the terminal; First as a box; the task in a toast', async ({ page }) => {
        const { history } = await setup(page);
        await openManager(page, { tab: 'places' });
        await allPlace(page, 'Brno').locator('.hm-p-plan').click();
        await expect(placeDialog(page)).toBeVisible();
        await expect(placeDialog(page).locator('#hpf-title')).toHaveText('Plan the local history of Brno?');
        await expect(placeDialog(page).locator('.hpf-mode')).toContainText('usual place');
        const go = placeDialog(page).locator('#hpf-go');
        await expect(go).toContainText('Plan');
        await expect(go.locator('.research-ai-badge')).toHaveCount(1);
        await placeDialog(page).locator('.hpf-first input').check();
        await expect(go).toContainText('Plan first');
        await expect(placeDialog(page).locator('.hpf-mode')).toContainText('goes first');
        await go.click();
        await expect(placeDialog(page)).toBeHidden();
        await expect.poll(() => history.writes.plan.at(-1)).toEqual({ place: 'L0002', first: true });
        await expect(toast(page, /The local history of Brno is planned · T0901/)).toBeVisible();
        // Nothing went to the terminal.
        expect(await page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links)).toEqual([]);
        // Hůrecko has no region: nothing to plan.
        await expect(allPlace(page, 'Hůrecko').locator('.hm-p-plan')).toHaveCount(0);
    });

    test('a refusal in the dialog; Search again of a place done goes with redo', async ({ page }) => {
        const { history } = await setup(page);
        history.planRefuse = { L0006: { status: 409, code: 'history.shared' } };
        await openManager(page, { tab: 'places' });
        await allPlace(page, 'Kvaržany').locator('.hm-dots').click();
        await expect(menu(page).locator('[data-scope="planPlace"] .research-ai-badge')).toHaveCount(1);
        await menu(page).locator('[data-scope="planPlace"]').click();
        await placeDialog(page).locator('#hpf-go').click();
        await expect(placeDialog(page).locator('.hpf-note')).toHaveText(/no shared history folder/);
        await placeDialog(page).locator('.hpf-foot [data-hpf="cancel"]').click();

        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ site: 'Čapkov' }));
        const again = modal(page).locator('.hm-detail-again');
        await expect(again.locator('.research-ai-badge')).toHaveCount(1);
        await again.click();
        await expect(placeDialog(page).locator('#hpf-title')).toHaveText('Plan the local history of Čapkov?');
        await placeDialog(page).locator('#hpf-go').click();
        await expect.poll(() => history.writes.plan.at(-1)).toEqual({ place: 'L0001', redo: true });
    });
});

test.describe('an older research (spec 171 §8)', () => {
    test('without the tasks: no T-numbers, no Plan, Find first as before', async ({ page }) => {
        await setup(page, { features: HISTORY_R1_FEATURES });
        await openManager(page);
        await expect(modal(page).locator('.hm-task-id')).toHaveCount(0);
        await expect(modal(page).locator('.hm-queue-summary')).toHaveCount(0);
        await openMenu(page, 'at-lower-austria');
        const scopes = await menuScopes(page);
        expect(scopes).toContain('first');
        expect(scopes).not.toContain('taskNext');
        expect(scopes).not.toContain('plan');
        await page.keyboard.press('Escape');
        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ tab: 'places' }));
        await expect(allPlace(page, 'Brno')).toBeVisible();
        await expect(modal(page).locator('.hm-p-plan')).toHaveCount(0);
    });
});

// ——— A device (spec 171 §7): through the gateway's tunnel ———

test.describe('on a device of the home network (spec 171 §7)', () => {
    let gw: FakeGateway;
    let history: FakeHistory;
    let fake: FakeBridge;
    let writes: DeviceRequest[];
    test.beforeEach(async () => {
        history = fakeHistory171();
        writes = [];
        fake = { history, features: [...HISTORY_MANAGER2_FEATURES, 'device.gateway'], head: HEAD } as unknown as FakeBridge;
        gw = await startDeviceGateway();
        gw.trees = [{ id: UUID, name: 'Fíškovi', archive: false }];
        gw.clockOffsetMs = 0;
        gw.onTunnel = (req: DeviceRequest): TunnelReply | undefined => {
            if (req.tree !== UUID) return { s: 404, body: { code: 'tree.unknown' } };
            if (req.p === 'status') {
                return { s: 200, body: {
                    ok: true, tree: { id: UUID, name: 'Fíškovi' }, head: fake.head, links: LINKS, accepts: { mode: 'research', sync: { auto: 'off' } },
                    inbox: { trees: [], material: 0 }, lastIntake: null, sends: [], features: fake.features, queue: historyQueue(history),
                    history: { rev: history.rev }, experiments: { history: true, historyMode: 'auto', historyPlaces: false },
                    device: { id: 'D1', name: 'Telefon', kind: 'phone', actions: ['device.rename', 'device.unpair'] },
                } };
            }
            if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: historyGed() };
            if (req.m !== 'GET') writes.push(req);
            const r = fakeHistoryReply(fake, req.m, req.p, req.m === 'GET' ? undefined : req.b);
            return r ? { s: r.status, body: r.body } : undefined;
        };
    });
    test.afterEach(async () => { await gw.close(); });

    test('Plan is the computer\'s (its sentence); the order and parking stay', async ({ page }) => {
        await page.setViewportSize({ width: 1024, height: 768 });
        await seedResearchPromoSeen(page);
        await seedWhatsNewSeen(page);
        await seedSetting(page, 'fileCopyReminders', false);
        await seedSetting(page, 'onThisDay', false);
        await page.addInitScript(() => {
            try { localStorage.setItem('strom-tour-offered', '1'); } catch { /* none */ }
        });
        await page.goto(gw.pairCode().url);
        await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 15000 });
        await expect(page.locator('.person-card', { hasText: 'Jan' }).first()).toBeVisible();
        await expect.poll(() => history.reads, { timeout: 10000 }).toBeGreaterThan(0);
        await openManager(page);
        // No Plan on the cancelled region: the sentence in its ⋯ instead.
        await expect(regionRow(page, 'xx-belovrsko').locator('.hm-r-plan')).toHaveCount(0);
        await openMenu(page, 'xx-belovrsko');
        await expect(menu(page).locator('.hd-menu-note')).toHaveText('Planning is possible only on the computer with the research.');
        expect(await menuScopes(page)).not.toContain('plan');
        await page.keyboard.press('Escape');
        // The order changes from here.
        await openMenu(page, 'at-lower-austria');
        await menu(page).locator('[data-scope="taskNext"]').click();
        await expect.poll(() => history.queueWrites?.at(-1)).toEqual({ task: 'T0203', body: { do: 'next' } });
        await expect(toast(page, 'Task T0203 goes first.')).toBeVisible();
        // A place's own history: the sentence in the place's detail.
        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ site: 'Brno' }));
        await expect(modal(page).locator('.hm-detail-place .hm-detail-why')).toHaveText('Planning is possible only on the computer with the research.');
        expect(writes.some(w => w.p === 'history/plan')).toBe(false);
    });
});

// ——— The look (the role's rule): de at 1440 / 1024 / 390 / 844×390, light and dark, a long region ———

/** Screenshots of the look when asked for: C_SNIMKY=<folder>. */
const SHOTS = process.env.C_SNIMKY ?? '';
const shot = async (page: Page, name: string): Promise<void> => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    // The research's opening toast is not part of the look.
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.toast').forEach(t => { t.style.visibility = 'hidden'; }));
    await page.screenshot({ path: join(SHOTS, `C-${name}.png`) });
};

/** Nothing of the dialog wider than its box; the cells of a row (a region, a task, the Queue's, the dialog's foot) never on each other. */
async function noOverflow(page: Page, root: string): Promise<void> {
    const bad = await page.locator(root).evaluate((el) => {
        const out: string[] = [];
        for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
            if (!(e instanceof HTMLElement) || !e.offsetParent && e !== el) continue;
            const style = getComputedStyle(e);
            if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowX === 'hidden') continue;
            if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) out.push(`${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`);
        }
        const rows = [el, ...el.querySelectorAll<HTMLElement>('*')].filter(e => e instanceof HTMLElement
            && e.matches('.hm-row, .hm-task-row, .hm-r-state-line, .live-queue-row, .live-queue-main, .hpf-foot, .hm-detail-head'));
        for (const row of rows) {
            const cells = [...row.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.offsetParent !== null)
                .map(c => ({ c, r: c.getBoundingClientRect() })).filter(x => x.r.width > 0 && x.r.height > 0);
            for (let i = 0; i < cells.length; i++) {
                for (let j = i + 1; j < cells.length; j++) {
                    const a = cells[i].r, b = cells[j].r;
                    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) {
                        out.push(`overlap in ${row.className}: ${cells[i].c.className} × ${cells[j].c.className}`);
                    }
                }
            }
        }
        return out;
    }, undefined, { timeout: 2000 });
    expect(bad).toEqual([]);
}

const SIZES = [
    { name: '1440', width: 1440, height: 900 },
    { name: '1024', width: 1024, height: 768 },
    { name: '390', width: 390, height: 844 },
    { name: '844x390', width: 844, height: 390 },
];

test.describe('the look in German (spec 171 §3, §4)', () => {
    for (const size of SIZES) {
        for (const theme of ['light', 'dark']) {
            test(`${size.name} ${theme}: rows with tasks, the ⋯ with Park, the place's plan, the Queue's way back`, async ({ page }) => {
                await setup(page, { width: size.width, height: size.height, lang: 'de', theme, clock: true });
                const mobile = size.width <= 640;
                await openManager(page);
                await regionRow(page, LONG_REGION).scrollIntoViewIfNeeded();
                await expect(regionRow(page, LONG_REGION).locator('.hm-task-id')).toHaveText('T0208');
                await noOverflow(page, '#history-modal .modal');
                await shot(page, `radky-${size.name}-${theme}`);

                // The ⋯ of the long region, its Park step.
                await regionRow(page, LONG_REGION).locator('.hm-dots').click();
                const box = mobile ? page.locator('.bottom-sheet.hm-menu-sheet') : menu(page);
                await expect(box).toBeVisible();
                await box.locator('[data-scope="taskPark"]').click();
                await expect(box.locator('[data-menu="reason"]')).toBeVisible();
                await noOverflow(page, mobile ? '.bottom-sheet.hm-menu-sheet' : '.pm-lifeline-hmenu.hm-menu');
                await shot(page, `menu-odlozit-${size.name}-${theme}`);
                await page.keyboard.press('Escape');
                await page.keyboard.press('Escape');
                if (mobile) await page.evaluate(() => (window.Strom.UI as unknown as { hideBottomSheet(): void }).hideBottomSheet());

                // The long region's detail: its Tasks in the queue.
                await openManager(page, { region: LONG_REGION });
                await expect(modal(page).locator('.hm-tasks .hm-task-row[data-task="T0208"]')).toBeVisible();
                await noOverflow(page, '#history-modal .modal');
                await shot(page, `detail-ukoly-${size.name}-${theme}`);
                await openManager(page);

                // The place's plan, First checked.
                await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryPlaceFind(k: string): void }).openHistoryPlaceFind('Kvaržany'));
                await expect(placeDialog(page)).toBeVisible();
                await placeDialog(page).locator('.hpf-first input').check();
                await noOverflow(page, '#history-place-modal .modal');
                await shot(page, `planovani-mista-${size.name}-${theme}`);
                await placeDialog(page).locator('.hpf-foot [data-hpf="cancel"]').click();

                // The Queue with "Geschichte: … ›".
                await regionRow(page, 'cz-moravia').locator('.hm-task-id').click();
                const row = page.locator('#research-overview .live-queue-row[data-task="T0208"]');
                await expect(row.locator('.live-queue-hist')).toBeVisible();
                // The overview redraws from its timers: the row measured once it holds still.
                await expect(async () => {
                    await row.scrollIntoViewIfNeeded({ timeout: 1000 });
                    await noOverflow(page, '#research-overview .live-queue-row[data-task="T0208"]');
                }).toPass({ timeout: 10000 });
                await shot(page, `fronta-${size.name}-${theme}`);
            });
        }
    }
});
