import { test, expect, Page } from '@playwright/test';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * A phone of the home network takes the research's changes only while they are
 * looked at (spec 160 K6.5): in the overview or on the Research screen, quick
 * ones as one; elsewhere in the app only that something came is noted. Opening
 * the overview reads the latest state once with every change listed, a short
 * look leaves nothing half loaded, a write from here is seen at once and never
 * passes over what was missed. Invented data only (the Houbičkovi).
 */

const TREE = '3f6c1d20-8b4a-4d6e-9f80-6a2b3c4d5e71';
const NAME = 'Houbičkovi z Lomnice';
const HEADS = ['a1a1a1a1a1a1', 'b2b2b2b2b2b2', 'c3c3c3c3c3c3', 'd4d4d4d4d4d4', 'e5e5e5e5e5e5', 'f6f6f6f6f6f6'];
const FEATURES = ['device.gateway', 'material.list', 'waiting.groups', 'waiting.answer', 'waiting.sent', 'run.lines', 'run.stop', 'status.parts'];
/** How long nothing may come where nothing is to come. */
const QUIET_MS = 2500;

/** The research's version `n`: each one gives Bedla another occupation. */
const ged = (n: number): string => [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 20 NOV 2026', `1 _STROM_TREE ${TREE}`, `1 _STROM_HEAD ${HEADS[n]}`,
    '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', `1 NOTE ${NAME}`,
    '0 @P0001@ INDI', '1 NAME Bedla /Houbička/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', `1 OCCU version ${n}`, '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Liška /Kořenová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
    '0 @P0003@ INDI', '1 NAME Klouzek /Houbička/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', '1 FAMC @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@', '0 TRLR',
].join('\n');

let gw: FakeGateway;
/** The research's version now. */
let version = 0;
/** Holds the next answers with the tree (a slow line). */
let slowTree: Promise<void> | null = null;
let sent: string[] = [];
let sends: Record<string, unknown>[] = [];

const rev = (n: number): string => `${String(n).padStart(2, '0')}aa11bb22cc33dd`;
const PARTS = (): Record<string, Record<string, unknown>> => ({
    waiting: { waiting: [] }, queue: { queue: [], queueMore: 0 }, researches: { researches: [] },
});

async function bridge(req: DeviceRequest): Promise<TunnelReply | undefined> {
    if (req.tree !== TREE) return { s: 404, body: { code: 'tree.unknown' } };
    const path = req.p.split('?')[0];
    if (path === 'status') {
        const light = req.p.includes('parts=1') || JSON.stringify(req).includes('parts');
        const all = PARTS();
        return { s: 200, body: {
            ok: true, tree: { id: TREE, name: NAME }, head: HEADS[version], links: ['send', 'open', 'live', 'app', 'setup', 'chat', 'task'],
            accepts: { mode: 'research', gedcom: true, sync: { auto: 'off' }, sources: true }, inbox: { trees: [], material: 0 }, lastIntake: null, sends,
            features: FEATURES, caps: {}, working: [], runs: [], runsEnded: [],
            ...(light ? { parts: Object.fromEntries(Object.keys(all).map(k => [k, rev(version)])) } : Object.assign({}, ...Object.values(all))),
            device: { id: gw.devices[0]?.id, name: 'Phone', kind: 'phone', actions: [] },
        } };
    }
    if (path.startsWith('status/')) {
        const name = path.slice('status/'.length);
        const part = PARTS()[name];
        return part ? { s: 200, body: { part: name, rev: rev(version), head: HEADS[version], ...part } } : { s: 404, body: { code: 'part.unknown' } };
    }
    if (path === 'tree.ged') {
        const n = version;
        if (slowTree) await slowTree;
        return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged(n) };
    }
    if (path === 'log') return { s: 200, body: { entries: [] } };
    if (path === 'material') return { s: 200, body: { files: [], batches: [], people: {} } };
    if (path === 'sync' && req.m === 'POST') {
        const body = Buffer.from((req as { b64?: string }).b64 ?? '', 'base64url').toString('utf8');
        sent.push(body);
        const parent = HEADS[version];
        sends.unshift({ intake: `R20261231${sent.length}`, at: new Date().toISOString(), state: 'written', decidedAt: new Date().toISOString(), changes: 1,
            tree: /1 _STROM_APP_TREE (\S+)/.exec(body)?.[1], sent: /1 _STROM_SENT (\S+)/.exec(body)?.[1] });
        version = 5;
        return { s: 200, body: { ok: true, changes: 1, inbox: false, head: HEADS[5], parent, conflicts: [], intake: `R20261231${sent.length}` } };
    }
    return undefined;
}

test.use({ hasTouch: true, isMobile: true, locale: 'en-US', timezoneId: 'UTC', viewport: { width: 390, height: 844 } });
test.beforeEach(async () => {
    version = 0; slowTree = null; sent = []; sends = [];
    gw = await startDeviceGateway();
    gw.trees = [{ id: TREE, name: NAME, archive: false }];
    gw.onTunnel = bridge;
});
test.afterEach(async () => { await gw.close(); });

/** The tree read, the statuses (whole or light) and their parts asked so far. */
const asked = () => {
    const of = (f: (p: string) => boolean): number => gw.tunnelled.filter(r => r.m === 'GET' && f(r.p.split('?')[0])).length;
    return { tree: of(p => p === 'tree.ged'), status: of(p => p === 'status'), parts: of(p => p.startsWith('status/')), log: of(p => p === 'log') };
};

/** The agent writes: the research's next version, told by the event with its lines. */
function agentWrites(n: number): void {
    version = n;
    gw.sendEvent({ event: 'change', data: { head: HEADS[n], at: new Date().toISOString(), what: [`person P0001: Bedla Houbička, version ${n}`] } });
}
const occupation = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify(
    Object.values(window.Strom.DataManager.getData().persons).find(p => p.refn === 'P0001') ?? {}).match(/version \d/)?.[0] ?? '');
const ui = <T>(page: Page, what: string, ...args: unknown[]): Promise<T> => page.evaluate(([what, args]) =>
    (window.Strom.UI as unknown as Record<string, (...a: unknown[]) => unknown>)[what as string](...args as unknown[]), [what, args] as const) as Promise<T>;

/** Paired, the tree loaded, the family shown (not the Research screen); `follow`: followed live. */
async function opened(page: Page, follow: boolean): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'onThisDay', false);
    await page.addInitScript(() => { localStorage.setItem('strom-tour-offered', '1'); localStorage.setItem('strom-device-home-line', 'hidden'); });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    if (await page.evaluate(() => (window.Strom.UI as unknown as { phoneResearchActive(): boolean }).phoneResearchActive())) await page.locator('#bb-view-family').click();
    await expect(page.locator('.person-card', { hasText: 'Klouzek' }).first()).toBeVisible({ timeout: 15000 });
    await page.waitForFunction(() => {
        const tm = window.Strom.TreeManager;
        return Object.keys(window.Strom.DataManager.getData().persons).length > 0 && !!tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.fingerprint;
    });
    await expect(page.locator('.toast--progress')).toHaveCount(0, { timeout: 15000 });
    await expect.poll(() => page.evaluate(id => window.Strom.UI.researchSyncCapable(id) && window.Strom.UI.researchBridgeUp(id), TREE), { timeout: 15000 }).toBe(true);
    if (!follow) return;
    await page.evaluate(() => { void (window.Strom.UI as unknown as { startFollowLive(from: string): unknown }).startFollowLive('menu'); });
    await expect.poll(() => page.evaluate(() => window.Strom.DataManager.isLiveFollowing()), { timeout: 15000 }).toBe(true);
    await expect.poll(() => gw.streams()).toBeGreaterThan(0);
    await page.waitForTimeout(1500); // (the first status and the history of the following)
}

test('elsewhere in the app: a change is only noted; the overview reads the latest state once, with every change', async ({ page }) => {
    await opened(page, true);
    const before = asked();
    for (const n of [1, 2, 3]) agentWrites(n);
    // The panel's "new changes" says it, nothing is read.
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('3');
    await page.waitForTimeout(QUIET_MS);
    expect(asked()).toEqual(before);
    expect(await occupation(page)).toBe('version 0');

    await ui(page, 'openResearchOverview');
    await expect(page.locator('#research-overview')).toBeVisible();
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 3');
    await page.waitForTimeout(QUIET_MS);
    expect(asked().tree).toBe(before.tree + 1);
    // Every change missed is listed.
    for (const n of [1, 2, 3]) await expect(page.locator('#research-overview')).toContainText(`version ${n}`);
});

test('the overview open: a change comes by itself, quick ones as one', async ({ page }) => {
    await opened(page, true);
    await ui(page, 'openResearchOverview');
    await expect(page.locator('#research-overview')).toBeVisible();
    await page.waitForTimeout(1500);
    const before = asked();
    agentWrites(1);
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 1');
    expect(asked().tree).toBe(before.tree + 1);
    for (const n of [2, 3, 4]) agentWrites(n);
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 4');
    await page.waitForTimeout(QUIET_MS);
    expect(asked().tree).toBe(before.tree + 2);
});

test('the overview without news reads nothing of the tree', async ({ page }) => {
    await opened(page, true);
    const before = asked();
    for (let i = 0; i < 3; i++) {
        await ui(page, 'openResearchOverview');
        await expect(page.locator('#research-overview')).toBeVisible();
        await page.waitForTimeout(300);
        await ui(page, 'closeResearchOverview');
    }
    await page.waitForTimeout(QUIET_MS);
    expect(asked().tree).toBe(before.tree);
    expect(asked().parts).toBe(before.parts);
});

test('a short look and away: nothing half loaded; the next look reads it', async ({ page }) => {
    await opened(page, true);
    agentWrites(1);
    let go = (): void => {};
    slowTree = new Promise(r => { go = r; });
    const before = asked();
    await ui(page, 'openResearchOverview');
    await expect.poll(() => asked().tree).toBe(before.tree + 1);
    await ui(page, 'closeResearchOverview');
    go();
    slowTree = null;
    await page.waitForTimeout(QUIET_MS);
    expect(await occupation(page)).toBe('version 0');
    expect(await page.evaluate(() => { const tm = window.Strom.TreeManager; return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.head; })).toBe(HEADS[0]);
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('1');
    await ui(page, 'openResearchOverview');
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 1');
});

test('back from the background: read only in the overview', async ({ page }) => {
    await opened(page, true);
    const seen = (v: 'hidden' | 'visible') => page.evaluate(v => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
        document.dispatchEvent(new Event('visibilitychange'));
    }, v);
    await seen('hidden');
    agentWrites(1);
    await page.waitForTimeout(500);
    const before = asked().tree;
    await seen('visible');
    await page.waitForTimeout(QUIET_MS);
    expect(asked().tree).toBe(before);
    await ui(page, 'openResearchOverview');
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 1');
    await seen('hidden');
    agentWrites(2);
    await page.waitForTimeout(QUIET_MS);
    expect(await occupation(page)).toBe('version 1');
    await seen('visible');
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 2');
});

test('a write from here is seen at once, with what was missed', async ({ page }) => {
    await opened(page, true);
    agentWrites(1);
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('1');
    const before = asked().tree;
    // What an answered task does once the research has written it: its own head read now.
    version = 2;
    await ui(page, 'liveLoadAfterWrite', HEADS[2]);
    expect(await occupation(page)).toBe('version 2');
    expect(asked().tree).toBe(before + 1);
    // The missed change is listed, not lost.
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('1');
});

test('loaded by hand anywhere', async ({ page }) => {
    await opened(page, false);
    agentWrites(1);
    await page.waitForTimeout(QUIET_MS);
    expect(await occupation(page)).toBe('version 0');
    await page.evaluate(() => { void (window.Strom.UI as unknown as { researchLoadNewer(o?: unknown): unknown }).researchLoadNewer(); });
    // What it brings is shown first, as ever.
    await page.getByRole('button', { name: 'Load', exact: true }).click({ timeout: 15000 });
    await expect.poll(() => occupation(page), { timeout: 15000 }).toBe('version 1');
});

test('an edit sent over an older tree: goes with the version it was made on, the missed changes stay to be loaded', async ({ page }) => {
    await opened(page, false);
    agentWrites(1);
    agentWrites(2);
    await page.waitForTimeout(QUIET_MS);
    expect(await occupation(page)).toBe('version 0');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const p = Object.values(dm.getData().persons).find(x => x.refn === 'P0003')!;
        dm.updatePerson(p.id, { firstName: 'Klouzek Strakoš' });
    });
    await page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });
    await expect.poll(() => sent.length, { timeout: 25000 }).toBe(1);
    // The research tells the edit from its own newer changes by the version it was made on.
    expect(sent[0]).toContain(`1 _STROM_HEAD ${HEADS[0]}`);
    expect(sent[0]).toContain('Klouzek Strakoš');
    await expect.poll(() => page.evaluate(() => { const tm = window.Strom.TreeManager; return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.sent?.state; }), { timeout: 25000 }).toBe('written');
    // Never taken as in step with the versions it has not seen; the edit is still here.
    const now = await page.evaluate(() => { const tm = window.Strom.TreeManager; return {
        head: tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.head,
        edited: Object.values(window.Strom.DataManager.getData().persons).some(p => p.firstName === 'Klouzek Strakoš') }; });
    expect(now).toEqual({ head: HEADS[0], edited: true });
});
