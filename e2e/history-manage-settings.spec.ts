import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    fakeBridge, fakeHistory171, fakeHistoryReply, historyGed, historyQueue, openResearch, openHistorySet, poll, links,
    HISTORY_MANAGER2_FEATURES, HISTORY_R1_FEATURES, LONG_REGION, UUID, HEAD, FakeBridge, FakeHistory,
} from './research-bridge.js';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * History manager 2, searching and where a place's own history starts (spec 171 U4 §5–§8): "Searching ▾" in the
 * header (the way of searching over the bridge with its sentence about the tasks still queued and the way to them,
 * "Local history by itself" with the AI badge); the Places tab (how it comes, the filter by the place's own history,
 * Plan in a row, the suggestions with their state); the person card's one row of all the person's places and its
 * menu; a device (read only, its sentences); edge states (the research not running, an archive, the places' search
 * off, a task starting under its open menu, an older research). The look in German at four sizes. Invented data.
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup', 'experiment'];
/** A place whose name is long (the look's rule: about 30 characters), in the long region. */
const LONG_PLACE = 'Horní Ostrovid nad Ostroleskou pánví';

/** Jan lived at more places than Čapkov: Kutná Hora (planned), Kvaržany (not looked for), Hůrecko (no region), Brno. */
function cardGed(long = false): string {
    const resi = (year: number, place: string) => `1 RESI\n2 DATE ${year}\n2 PLAC ${place}\n`;
    return historyGed().replace('2 PLAC Čapkov\n1 DEAT', '2 PLAC Čapkov\n'
        + (long ? resi(1870, LONG_PLACE) : '')
        + resi(1885, 'Kutná Hora') + resi(1890, 'Kvaržany') + resi(1895, 'Hůrecko') + resi(1900, 'Brno') + '1 DEAT');
}

/** The long place with its own task first (named on the card's row). */
function withLongPlace(h: FakeHistory): FakeHistory {
    h.payload.places[LONG_PLACE] = { events: [], regions: [{ id: LONG_REGION }], persons: 2, id: 'L0007',
        tasks: [{ id: 'T0610', what: 'place', state: 'open', pos: 7, own: 'next' }] };
    return h;
}

async function setup(page: Page, opts: { history?: FakeHistory; features?: string[]; width?: number; height?: number; lang?: string; theme?: string; ged?: string } = {}):
    Promise<{ bridge: FakeBridge; history: FakeHistory }> {
    if (opts.width) await page.setViewportSize({ width: opts.width, height: opts.height ?? 844 });
    const history = opts.history ?? fakeHistory171();
    const ged = opts.ged ?? historyGed();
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

/** The research changed its answer: read again. */
async function changed(page: Page, history: FakeHistory, change: (h: FakeHistory) => void): Promise<void> {
    const reads = history.reads;
    change(history);
    history.rev = `h${Number(history.rev.replace(/\D/g, '')) + 1}`;
    history.payload.state.rev = history.rev;
    await poll(page);
    await expect.poll(() => history.reads).toBeGreaterThan(reads);
}

const modal = (page: Page) => page.locator('#history-modal');
const regionRow = (page: Page, key: string) => modal(page).locator(`.hm-region[data-key="${key}"]`);
const allPlace = (page: Page, key: string) => modal(page).locator(`.hm-group[data-group="all"] .hm-place[data-place="${key}"]`);
const menu = (page: Page) => page.locator('.pm-lifeline-hmenu.hm-menu');
const menuScopes = (page: Page, box = menu(page)) => box.locator('[data-scope]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.scope ?? ''));
const toast = (page: Page, text: string | RegExp) => page.locator('.toast', { hasText: text });
const placeDialog = (page: Page) => page.locator('#history-place-modal');
const placesRow = (page: Page) => page.locator('#pm-lifeline-body .pm-lifeline-row[data-place-row="places"]');
const placesMenu = (page: Page) => page.locator('.pm-lifeline-hmenu.pm-hp-menu');
const pfilter = (page: Page) => modal(page).locator('select[data-hm="pfilter"]');

async function openManager(page: Page, opts: { tab?: string; region?: string; site?: string } = {}): Promise<void> {
    await page.evaluate((o) => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage(o), opts);
    await expect(modal(page)).toBeVisible();
    await expect(modal(page).locator('.hm-state-text').first()).not.toHaveText(/Loading|Lädt|Načítá/);
}

const idOf = (page: Page, first: string) => page.evaluate((first) =>
    (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === first)!.id, first);

async function openCard(page: Page, first = 'Jan'): Promise<void> {
    await page.evaluate(() => {
        (window.Strom.UI as unknown as { closeHistoryManage(): void }).closeHistoryManage();
        window.Strom.UI.forceCloseModal();
    });
    const id = await idOf(page, first);
    await page.evaluate((id) => window.Strom.UI.showEditPersonModal(id), id);
    await expect(page.locator('#pm-lifeline-section')).toBeVisible();
}

test.describe('Searching ▾ in the header (spec 171 §5)', () => {
    test('the way of searching goes over the bridge; the tasks still queued said with the way to them; Local history by itself with the AI badge', async ({ page }) => {
        const { history } = await setup(page);
        await openManager(page);
        await expect(modal(page).locator('#hm-set-body')).toHaveCount(0);
        await openHistorySet(page);
        const seg = modal(page).locator('#hm-set .hm-set-seg');
        await expect(seg.locator('[data-mode="auto"]')).toHaveAttribute('aria-checked', 'true');
        await expect(modal(page).locator('#hm-set .hm-set-note').first()).toHaveText(/^Automatically:/);

        // Local history by itself: off; on over the bridge (the agent's paid work), no terminal.
        const self = modal(page).locator('#hm-set [data-switch="placesSelf"]');
        await expect(self.locator('.hm-switch-text')).toHaveText('Local history by itself: off');
        await expect(self.locator('[data-hm="selfOn"] .research-ai-badge')).toHaveCount(1);
        await self.locator('[data-hm="selfOn"]').click();
        await expect.poll(() => history.offs.at(-1)).toEqual({ historyPlaces: true });
        await expect(self.locator('.hm-switch-text')).toHaveText('Local history by itself: on');
        await self.locator('[data-hm="selfOff"]').click();
        await expect.poll(() => history.offs.at(-1)).toEqual({ historyPlaces: false });
        await expect(self.locator('.hm-switch-text')).toHaveText('Local history by itself: off');

        // Only what is planned: its sentence, the tasks still queued; "by itself" goes away.
        await seg.locator('[data-mode="planned"]').click();
        await expect.poll(() => history.offs.at(-1)).toEqual({ historyMode: 'planned' });
        await expect(seg.locator('[data-mode="planned"]')).toHaveAttribute('aria-checked', 'true');
        await expect(modal(page).locator('#hm-set .hm-set-note').first()).toHaveText(/^Only what is planned:/);
        await expect(modal(page).locator('#hm-set .hm-set-warn')).toContainText(/history tasks stay queued/);
        await expect(self).toHaveCount(0);
        await expect(modal(page).locator('.hm-set-sum')).toContainText(/Only what is planned|planned/i);
        expect(await links(page)).toEqual([]);

        // The way to them: the research's Queue filtered to history.
        await modal(page).locator('#hm-set [data-hm="showQueueHistory"]').click();
        await expect(page.locator('#research-overview')).toBeVisible();
    });

    test('an older research: only today\'s switches, pace and kinds — no way of searching, no "by itself"', async ({ page }) => {
        await setup(page, { features: HISTORY_R1_FEATURES, history: fakeHistory171({ pace: 'rare' }) });
        await openManager(page);
        await openHistorySet(page);
        await expect(modal(page).locator('#hm-set .hm-set-seg')).toHaveCount(0);
        await expect(modal(page).locator('#hm-set [data-switch="placesSelf"]')).toHaveCount(0);
        await expect(modal(page).locator('#hm-set .hm-state-pace')).toBeVisible();
        await expect(modal(page).locator('.hm-places-how')).toHaveCount(0);
    });
});

test.describe('the Places tab (spec 171 §6)', () => {
    test('how it comes; the filter by the place\'s own history, kept; Plan in a row; the suggestions with their state', async ({ page }) => {
        await setup(page);
        await openManager(page, { tab: 'places' });
        await expect(modal(page).locator('.hm-places-how')).toHaveText('Local history is looked for at planned places; by itself only with "Local history by itself" on.');
        await expect(pfilter(page).locator('option')).toHaveText(['all', 'not looked for (5)', 'planned (1)', 'done (1)']);
        await expect(allPlace(page, 'Kvaržany').locator('.hm-p-state')).toContainText('Local history: not looked for');
        await expect(allPlace(page, 'Kvaržany').locator('.hm-p-plan .research-ai-badge')).toHaveCount(1);
        // The suggestion: its state and task instead of the terminal's "Find local history…".
        const sugg = modal(page).locator('.hm-group[data-group="suggest"] .hm-place[data-place="Kutná Hora"]');
        await expect(sugg).toContainText('T0207');
        await expect(sugg.locator('[data-hm="find"]')).toHaveCount(0);

        await pfilter(page).selectOption('planned');
        await expect(modal(page).locator('.hm-group[data-group="all"] .hm-place')).toHaveCount(1);
        await expect(allPlace(page, 'Kutná Hora')).toBeVisible();
        await expect(modal(page).locator('.hm-group[data-group="all"] .hm-group-title')).toHaveText('All places · 1');
        await expect(pfilter(page)).toBeFocused();
        await pfilter(page).selectOption('done');
        await expect(allPlace(page, 'Čapkov')).toBeVisible();
        await expect(allPlace(page, 'Kutná Hora')).toHaveCount(0);
        expect(await page.evaluate(() => window.Strom.SettingsManager.getHistoryPlacesFilter())).toBe('done');
        // Kept: the manager opened again filters the same way.
        await page.evaluate(() => window.Strom.UI.forceCloseModal());
        await openManager(page, { tab: 'places' });
        await expect(pfilter(page)).toHaveValue('done');
        await pfilter(page).selectOption('all');

        // Plan in the row: the place's confirmation over the bridge.
        await allPlace(page, 'Kvaržany').locator('.hm-p-plan').click();
        await expect(placeDialog(page)).toBeVisible();
        await expect(placeDialog(page).locator('#hpf-title')).toHaveText('Plan the local history of Kvaržany?');
    });

    test('an older research: no filter, no note, the terminal\'s "Find local history…" as before', async ({ page }) => {
        await setup(page, { features: HISTORY_R1_FEATURES });
        await openManager(page, { tab: 'places' });
        await expect(pfilter(page)).toHaveCount(0);
        await expect(modal(page).locator('.hm-places-how')).toHaveCount(0);
        await expect(modal(page).locator('.hm-group[data-group="suggest"] [data-hm="find"]')).toHaveCount(1);
    });
});

test.describe('the person card: one row for all the person\'s places (spec 171 §6)', () => {
    test('done and planned by name, the rest as a count; its menu plans a place over the bridge; the row then says its task', async ({ page }) => {
        const { history } = await setup(page, { ged: cardGed() });
        await openCard(page);
        const row = placesRow(page);
        await expect(row).toBeVisible();
        await expect(page.locator('#pm-lifeline-body .pm-lifeline-row[data-place-row]')).toHaveCount(1);
        await expect(row.locator('.pm-hp-title')).toHaveText("The person's places:");
        await expect(row.locator('.pm-hp-name')).toHaveText(['Čapkov', 'Kutná Hora']);
        await expect(row.locator('.pm-hp-item').nth(0)).toContainText('done');
        await expect(row.locator('.pm-hp-item').nth(1)).toContainText('T0207');
        const more = row.locator('[data-hplaces]');
        await expect(more).toHaveText('3 places without history ›');

        await more.click();
        await expect(placesMenu(page)).toBeVisible();
        await expect(placesMenu(page).locator('.pm-lifeline-hmenu-head')).toHaveText("The person's places without local history");
        expect(await menuScopes(page, placesMenu(page))).toEqual(['plan', 'plan', 'manage']);
        await expect(placesMenu(page).locator('[data-scope="plan"]').first()).toContainText('Kvaržany');
        await expect(placesMenu(page).locator('[data-scope="plan"] .research-ai-badge')).toHaveCount(2);
        // Hůrecko has no region: its state, nothing to plan.
        await expect(placesMenu(page).locator('.pm-hp-menu-row')).toContainText('Hůrecko');
        await expect(placesMenu(page).locator('.pm-hp-menu-row')).toContainText('once mapped to a region');

        await placesMenu(page).locator('[data-scope="plan"][data-key="Kvaržany"]').click();
        await expect(placeDialog(page)).toBeVisible();
        await expect(placeDialog(page).locator('#hpf-title')).toHaveText('Plan the local history of Kvaržany?');
        await placeDialog(page).locator('#hpf-go').click();
        await expect.poll(() => history.writes.plan.at(-1)).toEqual({ place: 'L0006' });
        await expect(toast(page, /The local history of Kvaržany is planned · T0901/)).toBeVisible();
        await expect(row.locator('.pm-hp-name')).toHaveText(['Čapkov', 'Kutná Hora', 'Kvaržany']);
        await expect(row.locator('.pm-hp-item', { hasText: 'Kvaržany' })).toContainText('T0901');
        await expect(row.locator('[data-hplaces]')).toHaveText('2 places without history ›');
        expect(await links(page)).toEqual([]);

        // "Manage history of places ›" opens the Places tab.
        await row.locator('[data-hplaces]').click();
        await placesMenu(page).locator('[data-scope="manage"]').click();
        await expect(modal(page)).toBeVisible();
        await expect(modal(page).locator('.hm-group[data-group="all"]')).toBeVisible();
    });

    test('a phone: the short row and a sheet of all the places', async ({ page }) => {
        await setup(page, { ged: cardGed(), width: 390, height: 844 });
        await openCard(page);
        const row = placesRow(page);
        await expect(row).toContainText('2 of 5 done or queued');
        await row.locator('[data-hplaces]').click();
        const sheet = page.locator('.bottom-sheet.pm-hp-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.pm-hp-menu-row')).toHaveCount(3);
        expect(await menuScopes(page, sheet)).toEqual(['plan', 'plan', 'manage']);
        await sheet.locator('.pm-lifeline-hsheet-cancel').click();
        await expect(sheet).toBeHidden();
    });

    test('an older research: the main place\'s row as before', async ({ page }) => {
        await setup(page, { ged: cardGed(), features: HISTORY_R1_FEATURES });
        await openCard(page);
        await expect(placesRow(page)).toHaveCount(0);
    });
});

test.describe('edge states (spec 171 §8)', () => {
    test('the research not running: the tasks as last known, the summary so, no Plan, Searching read only', async ({ page }) => {
        const { bridge } = await setup(page);
        bridge.down = true;
        await poll(page);
        await openManager(page);
        await expect(modal(page).locator('.hm-queue-summary')).toHaveText(/^Last known: 9 history tasks queued · 1 running/);
        await expect(regionRow(page, 'cz-moravia').locator('.hm-task-last')).toHaveText('· last known');
        await expect(modal(page).locator('.hm-r-plan')).toHaveCount(0);
        await openHistorySet(page);
        await expect(modal(page).locator('#hm-set [data-hm="mode"][data-mode="planned"]')).toBeDisabled();
        await expect(modal(page).locator('#hm-set [data-hm="selfOn"]')).toHaveCount(0);
        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ tab: 'places' }));
        await expect(modal(page).locator('.hm-p-plan')).toHaveCount(0);
    });

    test('an archive: its sentence, a row\'s ⋯ only hides and deletes, no Plan', async ({ page }) => {
        const { bridge } = await setup(page, { features: [...HISTORY_MANAGER2_FEATURES, 'tree.state'] });
        bridge.treeState = 'archive';
        await poll(page);
        await openManager(page);
        await expect(modal(page).locator('.hm-state-text').first())
            .toContainText('The research is an archive: history is neither searched nor planned in it. Hiding and deleting work.');
        await regionRow(page, 'cz-bohemia').locator('.hm-dots').click();
        await expect(menu(page)).toBeVisible();
        const scopes = await menuScopes(page);
        expect(scopes.length).toBeGreaterThan(0);
        expect(scopes.every(s => s === 'hideAll' || s === 'deleteAll')).toBe(true);
        await page.keyboard.press('Escape');
        await expect(modal(page).locator('.hm-r-plan')).toHaveCount(0);
        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ tab: 'places' }));
        await expect(modal(page).locator('.hm-p-plan')).toHaveCount(0);
    });

    test('the places\' search off: no Plan, its sentence and the way to switch it on', async ({ page }) => {
        await setup(page, { features: [...HISTORY_MANAGER2_FEATURES, 'experiments.split', 'experiments.off'],
            history: fakeHistory171({ split: { regions: true, places: false } }) });
        await openManager(page, { tab: 'places' });
        const off = modal(page).locator('.hm-places-off');
        await expect(off).toContainText('Local history is not searched for this tree.');
        await expect(off.locator('[data-hm="placesOn"]')).toBeVisible();
        await expect(modal(page).locator('.hm-p-plan')).toHaveCount(0);
        await off.locator('[data-hm="placesOn"]').click();
        await expect.poll(() => links(page)).toEqual([expect.stringMatching(/^strom-research:\/\/experiment\?.*name=placeHistory.*do=on/)]);
    });

    test('a task starting under its open ⋯: the menu closes, the row says so', async ({ page }) => {
        const { history } = await setup(page);
        await openManager(page);
        await regionRow(page, 'at-lower-austria').locator('.hm-dots').click();
        await expect(menu(page)).toBeVisible();
        await changed(page, history, (h) => {
            const t = (h.payload.regions!['at-lower-austria'].tasks as Record<string, unknown>[])[0];
            t.state = 'doing';
        });
        await expect(menu(page)).toHaveCount(0);
        await expect(modal(page).locator('.hm-row-note')).toContainText('Task T0203 has started meanwhile; the menu closed.');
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
            if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: cardGed() };
            if (req.m !== 'GET') writes.push(req);
            const r = fakeHistoryReply(fake, req.m, req.p, req.m === 'GET' ? undefined : req.b);
            return r ? { s: r.status, body: r.body } : undefined;
        };
    });
    test.afterEach(async () => { await gw.close(); });

    test('Searching read only with its sentence; no Plan in Places or on the card, their sentence instead', async ({ page }) => {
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
        await openHistorySet(page);
        await expect(modal(page).locator('#hm-set [data-hm="mode"][data-mode="planned"]')).toBeDisabled();
        await expect(modal(page).locator('#hm-set .hm-set-device')).toHaveText('Search settings change only on the computer with the research.');
        await expect(modal(page).locator('#hm-set [data-hm="selfOn"]')).toHaveCount(0);

        await page.evaluate(() => (window.Strom.UI as unknown as { openHistoryManage(o: object): void }).openHistoryManage({ tab: 'places' }));
        await expect(allPlace(page, 'Kvaržany')).toBeVisible();
        await expect(allPlace(page, 'Kvaržany').locator('.hm-p-plan')).toHaveCount(0);
        await expect(allPlace(page, 'Kvaržany').locator('.hm-p-device')).toHaveText('Planning is possible only on the computer with the research.');

        await openCard(page);
        await expect(placesRow(page).locator('.pm-hp-name')).toHaveText(['Čapkov', 'Kutná Hora']);
        await placesRow(page).locator('[data-hplaces]').click();
        await expect(placesMenu(page).locator('.pm-hp-menu-note')).toHaveText('Planning is possible only on the computer with the research.');
        expect(await menuScopes(page, placesMenu(page))).toEqual(['manage']);
        expect(writes.some(w => w.p === 'history/plan' || w.p === 'experiments')).toBe(false);
    });
});

// ——— The look (the role's rule): de at 1440 / 1024 / 390 / 844×390, light and dark, a long region and place ———

/** Screenshots of the look when asked for: D_SNIMKY=<folder>. */
const SHOTS = process.env.D_SNIMKY ?? '';
const shot = async (page: Page, name: string): Promise<void> => {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    // The research's opening toast is not part of the look.
    await page.evaluate(() => document.querySelectorAll<HTMLElement>('.toast').forEach(t => { t.style.visibility = 'hidden'; }));
    await page.screenshot({ path: join(SHOTS, `D-${name}.png`) });
};

/** Nothing wider than its box; the cells of a row never on each other. */
async function noOverflow(page: Page, root: string): Promise<void> {
    const bad = await page.locator(root).first().evaluate((el) => {
        const out: string[] = [];
        for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
            if (!(e instanceof HTMLElement) || !e.offsetParent && e !== el) continue;
            const style = getComputedStyle(e);
            if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowX === 'hidden') continue;
            if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) out.push(`${e.className || e.tagName} ${e.scrollWidth}>${e.clientWidth}`);
        }
        const rows = [el, ...el.querySelectorAll<HTMLElement>('*')].filter(e => e instanceof HTMLElement
            && e.matches('.hm-row, .hm-set-row, .hm-group-head, .hm-switch, .pm-lifeline-row'));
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

/** Found and scrolled to in one step: the dialog drawn again (a read, a write's answer) between the two would leave an element that is gone. */
async function scrollTo(page: Page, selector: string): Promise<void> {
    await page.waitForFunction((sel) => {
        const el = document.querySelector(sel) as (Element & { scrollIntoViewIfNeeded(center?: boolean): void }) | null;
        el?.scrollIntoViewIfNeeded(true);
        return !!el;
    }, selector);
}

const SIZES = [
    { name: '1440', width: 1440, height: 900 },
    { name: '1024', width: 1024, height: 768 },
    { name: '390', width: 390, height: 844 },
    { name: '844x390', width: 844, height: 390 },
];

test.describe('the look in German (spec 171 §5, §6)', () => {
    for (const size of SIZES) {
        for (const theme of ['light', 'dark']) {
            test(`${size.name} ${theme}: Searching ▾ open, Places with the filter, the card's row and its menu`, async ({ page }) => {
                await setup(page, { width: size.width, height: size.height, lang: 'de', theme, ged: cardGed(true),
                    history: withLongPlace(fakeHistory171({ pace: 'rare' })) });
                const mobile = size.width <= 640;
                await openManager(page);
                await openHistorySet(page);
                await modal(page).locator('#hm-set .hm-set-seg [data-mode="planned"]').click();
                await expect(modal(page).locator('#hm-set .hm-set-warn')).toBeVisible();
                await noOverflow(page, '#history-modal .modal');
                await scrollTo(page, '#history-modal #hm-set');
                await shot(page, `hledani-${size.name}-${theme}`);
                // Open, the box scrolls by itself: a phone held sideways keeps a row of the list in view.
                if (size.height <= 500) await expect(modal(page).locator('.hm-region').first()).toBeInViewport({ ratio: 0.6 });
                await modal(page).locator('#hm-set .hm-set-seg [data-mode="auto"]').click();
                await expect(modal(page).locator('#hm-set [data-switch="placesSelf"]')).toBeVisible();
                await noOverflow(page, '#history-modal .modal');

                // Places with the filter and the long place in the long region.
                await openManager(page, { tab: 'places' });
                await expect(pfilter(page)).toBeVisible();
                await scrollTo(page, `#history-modal .hm-group[data-group="all"] .hm-place[data-place="${LONG_PLACE}"]`);
                await expect(allPlace(page, LONG_PLACE)).toContainText('T0610');
                await noOverflow(page, '#history-modal .modal');
                await scrollTo(page, '#history-modal .hm-group[data-group="all"] .hm-group-head');
                await shot(page, `mista-${size.name}-${theme}`);

                // The card's one row and its menu (a phone: its sheet).
                await openCard(page);
                await scrollTo(page, '#pm-lifeline-body .pm-lifeline-row[data-place-row="places"]');
                await expect(placesRow(page)).toContainText(mobile ? '3 von 6' : LONG_PLACE);
                await noOverflow(page, '#pm-lifeline-body .pm-lifeline-row[data-place-row="places"]');
                await placesRow(page).locator('[data-hplaces]').click();
                const box = mobile ? page.locator('.bottom-sheet.pm-hp-sheet') : placesMenu(page);
                await expect(box).toBeVisible();
                await noOverflow(page, mobile ? '.bottom-sheet.pm-hp-sheet' : '.pm-lifeline-hmenu.pm-hp-menu');
                await shot(page, `karta-${size.name}-${theme}`);
            });
        }
    }
});
