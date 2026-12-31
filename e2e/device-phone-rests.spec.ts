import { test, expect, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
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

/** A one-colour PNG of its own. */
function png(shade: number): { sha: string; b64: string; bytes: number } {
    const chunk = (type: string, data: Buffer): Buffer => {
        const head = Buffer.alloc(4);
        head.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
        let c = 0xffffffff;
        for (const b of body) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
        const crc = Buffer.alloc(4);
        crc.writeUInt32BE((c ^ 0xffffffff) >>> 0);
        return Buffer.concat([head, body, crc]);
    };
    const ihdr = Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]);
    const file = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from([0, shade]))), chunk('IEND', Buffer.alloc(0))]);
    return { sha: createHash('sha256').update(file).digest('hex'), b64: file.toString('base64'), bytes: file.length };
}
/** The excerpts of the research: the second is never at the bridge, the third comes with version 2. */
const PHOTOS = [png(40), png(120), png(200)];
/** The album: many excerpts, said to be big, so a few are asked at a time (`album` of them). */
const ALBUM = Array.from({ length: 90 }, (_, i) => png(i + (i >= 40 ? 1 : 0)));

/** The research's version `n`: each one gives Bedla another occupation. */
const ged = (n: number): string => [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 20 NOV 2026', `1 _STROM_TREE ${TREE}`, `1 _STROM_HEAD ${HEADS[n]}`,
    '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', `1 NOTE ${NAME}`,
    '0 @P0001@ INDI', '1 NAME Bedla /Houbička/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', `1 OCCU version ${n}`, '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Liška /Kořenová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
    '0 @P0003@ INDI', '1 NAME Klouzek /Houbička/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', '1 FAMC @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
    ...(photos ? ['0 @S0001@ SOUR', '1 TITL Kronika Lomnice', '1 REFN S0001',
        ...PHOTOS.slice(0, n >= 2 ? 3 : 2).flatMap((p, i) => ['1 OBJE', '2 FORM png', '2 _STROM_KIND excerpt', `2 _STROM_CLIP C000${i + 1}`,
            `2 FILE strom-image:${p.sha}`, '3 _MIME image/png', '3 _WIDTH 1', '3 _HEIGHT 1', `3 _BYTES ${p.bytes}`])] : []),
    ...(album ? ['0 @S0002@ SOUR', '1 TITL Album z Lomnice', '1 REFN S0002',
        ...ALBUM.slice(0, album).flatMap((p, i) => ['1 OBJE', '2 FORM png', '2 _STROM_KIND excerpt', `2 _STROM_CLIP C${1001 + i}`,
            `2 FILE strom-image:${p.sha}`, '3 _MIME image/png', '3 _WIDTH 1', '3 _HEIGHT 1', '3 _BYTES 700000'])] : []),
    '0 TRLR',
].join('\n');

let gw: FakeGateway;
/** The research's version now. */
let version = 0;
/** Holds the next answers with the tree (a slow line). */
let slowTree: Promise<void> | null = null;
/** The research has images, given by their hash. */
let photos = false;
/** How many images of the album the research has, and how long an answer with some takes. */
let album = 0;
let albumMs = 0;
/** The hashes given, once per image given. */
let given: string[] = [];
/** The hashes asked, one entry per ask. */
let imagesAsked: string[][] = [];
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
            features: photos || album ? [...FEATURES, 'ged.stale', 'ged.etag', 'ged.imagesByHash'] : FEATURES, caps: {}, working: [], runs: [], runsEnded: [],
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
        const more = photos || album ? { ETag: `"${HEADS[n]}-ref"`, 'X-Strom-Head': HEADS[n], 'X-Strom-Images': 'ref' } : {};
        return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8', ...more }, body: ged(n) };
    }
    if (path === 'images' && req.m === 'POST') {
        const raw = (req as { b?: unknown }).b;
        const shas = (typeof raw === 'string' ? JSON.parse(raw) : raw as { images: string[] }).images as string[];
        imagesAsked.push(shas);
        if (album) {
            if (albumMs) await new Promise(r => setTimeout(r, albumMs));
            const some = ALBUM.filter(p => shas.includes(p.sha));
            given.push(...some.map(p => p.sha));
            return { s: 200, body: { images: some.map(p => ({ sha: p.sha, mime: 'image/png', bytes: p.bytes, data: p.b64 })), missing: [], more: [] } };
        }
        const have = PHOTOS.filter((p, i) => i !== 1 && shas.includes(p.sha));
        return { s: 200, body: { images: have.map(p => ({ sha: p.sha, mime: 'image/png', bytes: p.bytes, data: p.b64 })), missing: shas.filter(s => !have.some(p => p.sha === s)), more: [] } };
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
    version = 0; slowTree = null; sent = []; sends = []; photos = false; imagesAsked = []; album = 0; albumMs = 0; given = [];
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
        dm.updatePerson(p.id, { firstName: 'Klouzek Zvrkota' });
    });
    await page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });
    await expect.poll(() => sent.length, { timeout: 25000 }).toBe(1);
    // The research tells the edit from its own newer changes by the version it was made on.
    expect(sent[0]).toContain(`1 _STROM_HEAD ${HEADS[0]}`);
    expect(sent[0]).toContain('Klouzek Zvrkota');
    await expect.poll(() => page.evaluate(() => { const tm = window.Strom.TreeManager; return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.sent?.state; }), { timeout: 25000 }).toBe('written');
    // Never taken as in step with the versions it has not seen; the edit is still here.
    const now = await page.evaluate(() => { const tm = window.Strom.TreeManager; return {
        head: tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.head,
        edited: Object.values(window.Strom.DataManager.getData().persons).some(p => p.firstName === 'Klouzek Zvrkota') }; });
    expect(now).toEqual({ head: HEADS[0], edited: true });
});

test('an image the bridge does not have: a change comes without the whole file, new images after it, the notice once', async ({ page }) => {
    photos = true;
    await opened(page, true);
    const excerpts = (): Promise<number> => page.evaluate(() => Object.values(window.Strom.DataManager.getData().sources ?? {}).flatMap(s => s.excerpts ?? []).length);
    await expect.poll(excerpts, { timeout: 15000 }).toBe(1);
    const failed = page.locator('.toast', { hasText: /did not|could not|not load/i });
    const notices = await failed.count();
    await ui(page, 'openResearchOverview');
    await page.waitForTimeout(1500);
    const before = asked().tree;
    agentWrites(1);
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 1');
    agentWrites(2);
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 2');
    await expect.poll(excerpts, { timeout: 10000 }).toBe(2);
    await page.waitForTimeout(QUIET_MS);
    // One file by its hashes per change, never the file with every image in it.
    expect(asked().tree).toBe(before + 2);
    const trees = gw.tunnelled.filter(r => r.p.split('?')[0] === 'tree.ged');
    expect(trees.every(r => JSON.stringify(r).includes('ref'))).toBe(true);
    // An image once here is not asked again.
    expect(imagesAsked.filter(a => a.includes(PHOTOS[0].sha)).length).toBe(1);
    expect(imagesAsked.filter(a => a.includes(PHOTOS[2].sha)).length).toBe(1);
    expect(await failed.count()).toBeLessThanOrEqual(Math.max(1, notices));
    // Nothing of it counts as a change made here (a send of nothing stays nothing).
    expect(await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        const id = tm.getActiveTreeId()!;
        const link = tm.getTreeMetadata(id)!.research!;
        return (window.Strom.UI as unknown as { researchSyncFingerprints(t: string, l: unknown): { matchesBase: boolean } }).researchSyncFingerprints(id, link).matchesBase;
    })).toBe(true);
    expect(sent).toEqual([]);
});

test('an edit made while a version is being loaded in parts is never loaded over: asked about, as one made before', async ({ page }) => {
    await opened(page, false);
    version = 1;
    // The edit comes at the last moment before the tree is replaced.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager as unknown as { snapshotNow(...a: unknown[]): unknown } & typeof window.Strom.DataManager;
        const real = dm.snapshotNow;
        dm.snapshotNow = function (...a: unknown[]) {
            dm.snapshotNow = real;
            const p = Object.values(dm.getData().persons).find(x => x.refn === 'P0003')!;
            dm.updatePerson(p.id, { firstName: 'Klouzek Zvrkota' });
            return real.apply(dm, a);
        };
        (window as unknown as { __edited: () => boolean }).__edited = () => Object.values(dm.getData().persons).some(p => p.firstName === 'Klouzek Zvrkota');
    });
    await page.evaluate(() => { void (window.Strom.UI as unknown as { startFollowLive(w: string): unknown }).startFollowLive('menu'); });
    await expect.poll(() => page.evaluate(() => (window as unknown as { __edited(): boolean }).__edited()), { timeout: 15000 }).toBe(true);
    // The question of an edited tree, the edit in place behind it.
    await expect(page.getByRole('dialog').filter({ hasText: /changes|edited/i }).first()).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(QUIET_MS);
    expect(await page.evaluate(() => (window as unknown as { __edited(): boolean }).__edited())).toBe(true);
    expect(await occupation(page)).toBe('version 0');
});

/** The album's excerpts in the tree now. */
const albumHere = (page: Page): Promise<number> => page.evaluate(() =>
    Object.values(window.Strom.DataManager.getData().sources ?? {}).filter(s => s.refn === 'S0002').flatMap(s => s.excerpts ?? []).length);

/**
 * Before the tree is replaced: `batch` waits for the next images to go into the tree (at most a second);
 * `edit` edits it, the first `times` times. Counted (`__loads`).
 */
async function atEachLoad(page: Page, what: 'batch' | 'edit', times = Infinity): Promise<void> {
    await page.evaluate(([what, times]) => {
        const dm = window.Strom.DataManager as unknown as { snapshotNow(...a: unknown[]): Promise<unknown> } & typeof window.Strom.DataManager;
        const real = dm.snapshotNow;
        const w = window as unknown as { __loads: number };
        w.__loads = 0;
        dm.snapshotNow = async function (...a: unknown[]) {
            const n = ++w.__loads;
            if (what === 'batch') {
                await new Promise<void>(done => {
                    window.addEventListener('strom:images-arrived', () => done(), { once: true });
                    setTimeout(done, 1000);
                });
            } else if (n <= (times as number)) {
                const p = Object.values(dm.getData().persons).find(x => x.refn === 'P0003')!;
                dm.updatePerson(p.id, { firstName: `Klouzek ${'I'.repeat(n)}` });
            }
            return real.apply(dm, a);
        };
    }, [what, times] as const);
}
const loads = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __loads: number }).__loads);

for (const how of ['by hand', 'by following'] as const) {
    test(`a version loaded ${how} while photos keep coming: at the first try, no photo lost nor asked twice`, async ({ page }) => {
        album = ALBUM.length;
        albumMs = 80;
        await opened(page, false);
        await expect.poll(() => albumHere(page), { timeout: 15000 }).toBeGreaterThan(2);
        await atEachLoad(page, 'batch');
        version = 1;
        if (how === 'by hand') {
            await page.evaluate(() => { void (window.Strom.UI as unknown as { researchLoadNewer(o?: unknown): unknown }).researchLoadNewer(); });
            await page.getByRole('button', { name: 'Load', exact: true }).click({ timeout: 15000 });
        } else {
            await page.evaluate(() => { void (window.Strom.UI as unknown as { startFollowLive(w: string): unknown }).startFollowLive('menu'); });
        }
        await expect.poll(() => occupation(page), { timeout: 15000 }).toBe('version 1');
        // Loaded while the photos were still on their way, not once they ended.
        expect(given.length).toBeLessThan(ALBUM.length);
        expect(await loads(page)).toBe(1);
        const before = new Set(given);
        await expect.poll(() => albumHere(page), { timeout: 30000 }).toBe(ALBUM.length);
        expect(new Set(given).size).toBe(ALBUM.length);
        // At most the one answer on its way when the tree was replaced is asked for again.
        const twice = given.length - ALBUM.length;
        expect(twice, `${before.size} given before the load`).toBeLessThanOrEqual(3);
        // The photos are no change made here.
        expect(await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const id = tm.getActiveTreeId()!;
            return (window.Strom.UI as unknown as { researchSyncFingerprints(t: string, l: unknown): { matchesBase: boolean } }).researchSyncFingerprints(id, tm.getTreeMetadata(id)!.research!).matchesBase;
        })).toBe(true);
    });
}

test('edits that keep coming: the load ends after a few tries, never over an edit', async ({ page }) => {
    await opened(page, false);
    await atEachLoad(page, 'edit');
    version = 1;
    await page.evaluate(() => {
        const w = window as unknown as { __end: unknown };
        w.__end = null;
        const ui = window.Strom.UI as unknown as { showResearchUpdateConflict(...a: unknown[]): Promise<string> };
        // Each question about the edit answered: load without the changes made here so far.
        ui.showResearchUpdateConflict = async () => 'update';
        void (window.Strom.UI as unknown as { startFollowLive(f: string): Promise<unknown> }).startFollowLive('menu').then(() => { w.__end = true; });
    });
    await expect.poll(() => page.evaluate(() => (window as unknown as { __end: unknown }).__end), { timeout: 20000 }).toBe(true);
    expect(await loads(page)).toBe(4);
    // The last edit stands, the version is not in place, the photos and edits go on.
    expect(await page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).find(p => p.refn === 'P0003')!.firstName)).toBe('Klouzek IIII');
    expect(await occupation(page)).toBe('version 0');
    await expect(page.locator('.toast', { hasText: 'The tree stays unchanged.' })).toBeVisible();
    expect(await page.evaluate(() => window.Strom.DataManager.isLiveFollowing())).toBe(false);
});

/** A house's automatic portrait and a mark of quality as the app writes them by itself, `n` of them so far. */
const appWrites = (page: Page, n: number): Promise<boolean> => page.evaluate((n) => {
    const dm = window.Strom.DataManager;
    const at = new Date(0).toISOString();
    dm.replaceQualityDismissed([...(dm.getData().qualityDismissed ?? []), { kind: 'eventAfterDeath', persons: [Object.keys(dm.getData().persons)[0]], subject: String(1900 + n), at }] as never);
    return dm.setHouseUserDataQuiet(`lomnice|${n}` as never, { portrait: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2Q==',
        portraitSource: { region: { x: 0, y: 0, w: 1, h: 1 }, by: 'auto', from: { kind: 'research', file: `${n}.jpg`, sha: String(n).repeat(64) } } } as never, 'portrait');
}, n);
const appWrote = (page: Page): Promise<{ houses: number; marks: number }> => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    return { houses: Object.values(d.houses ?? {}).filter(h => h.portrait).length, marks: (d.qualityDismissed ?? []).length };
});
const loadByHand = (page: Page): Promise<void> => page.evaluate(() => {
    const w = window as unknown as { __end: boolean };
    w.__end = false;
    void (window.Strom.UI as unknown as { researchLoadNewer(): Promise<unknown> }).researchLoadNewer().then(() => { w.__end = true; });
});
const loadEnded = (page: Page): Promise<boolean> => page.evaluate(() => (window as unknown as { __end: boolean }).__end);

test('one Load is one answer: what the app writes by itself meanwhile asks nothing again and is kept', async ({ page }) => {
    await opened(page, false);
    version = 1;
    await loadByHand(page);
    const load = page.locator('#research-load-ok');
    let asked = 0;
    // Portraits and marks come while each question stands, as they do on a big tree.
    for (let n = 1; n <= 5; n++) {
        await expect.poll(async () => await load.count() > 0 || await loadEnded(page), { timeout: 15000 }).toBe(true);
        if (await loadEnded(page)) break;
        asked++;
        expect(await appWrites(page, n)).toBe(true);
        await load.click();
        await expect(load).toHaveCount(0);
    }
    expect(asked).toBe(1);
    expect(await occupation(page)).toBe('version 1');
    expect(await appWrote(page)).toEqual({ houses: 1, marks: 1 });
});

test('an edit made after Load was answered is asked about, never lost, even with the app writing too', async ({ page }) => {
    await opened(page, false);
    await atEachLoad(page, 'edit', 1);
    version = 1;
    await loadByHand(page);
    const load = page.locator('#research-load-ok');
    await expect(load).toBeVisible({ timeout: 15000 });
    expect(await appWrites(page, 1)).toBe(true);
    await load.click();
    // The edit came while the version was put in: a new question, about it, and nothing loaded over it.
    const question = page.locator('.modal-overlay.active');
    await expect(question).toBeVisible({ timeout: 15000 });
    await expect(load).toHaveCount(0);
    const name = (): Promise<string> => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).find(p => p.refn === 'P0003')!.firstName);
    expect(await name()).toBe('Klouzek I');
    expect(await occupation(page)).toBe('version 0');
    await question.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect.poll(() => loadEnded(page)).toBe(true);
    expect(await name()).toBe('Klouzek I');
    expect(await occupation(page)).toBe('version 0');
    expect(await appWrote(page)).toEqual({ houses: 1, marks: 1 });
});

test('closed while photos come, opened again: the rest come', async ({ page }) => {
    album = ALBUM.length;
    albumMs = 80;
    await opened(page, false);
    await expect.poll(() => albumHere(page), { timeout: 15000 }).toBeGreaterThan(10);
    await page.reload();
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    expect(await albumHere(page)).toBeLessThan(ALBUM.length);
    await expect.poll(() => albumHere(page), { timeout: 30000 }).toBe(ALBUM.length);
});

test('the changes seen in the overview are no news back in the tree', async ({ page }) => {
    await opened(page, true);
    agentWrites(1);
    agentWrites(2);
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('2');
    await ui(page, 'openResearchOverview');
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 2');
    // One that comes while it is looked at is seen too.
    agentWrites(3);
    await expect.poll(() => occupation(page), { timeout: 10000 }).toBe('version 3');
    await ui(page, 'closeResearchOverview');
    await expect(page.locator('#live-panel')).toBeVisible();
    await expect(page.locator('#live-panel .live-panel-new')).toHaveCount(0);
    // The next one is news again.
    agentWrites(4);
    await expect(page.locator('#live-panel .live-panel-new')).toContainText('1');
});
