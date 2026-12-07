import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * The app's own records (spec 168 U4, K1.1) against a REAL research bridge,
 * not a mock: on the computer a list of people, a saved table view, a
 * portrait cut from a photo and two "not an error" marks (one of a person's
 * finding, one of a house's without people: `quality.house`) are made and
 * sent; the bridge's `tree.ged` gives them back (`_STROM_LISTS`/`_VIEWS`, the
 * crop under its portrait with `_STROM_CROPS Y` only after the send, D1), the
 * marks by `/quality` (never `_STROM_NOTERR`, V5). A device then opens the
 * tree for the first time through a gateway that carries every request to
 * that bridge as the research's own gateway does (`carry` of its
 * device-gateway.ts: the app's origin, the path under the bridge's secret,
 * the body, Content-Type, If-None-Match, X-Strom-App-Version; its answer with
 * the bridge's X-Strom-* headers; GET status as `statusForDevice`; each path
 * judged by the research's own `deviceAllows`). The device shows the list in
 * the menu, the whole photo and the crop editor, the saved view, the finding
 * hidden; a list made and a crop changed there come back to the computer; a
 * research's older `tree.ged` without the marks takes nothing away.
 *
 * STROM_E2E_APP_RECORDS_BRIDGE: a JSON file describing a synthetic research
 * (invented data, a sandbox of its own) and its running bridge:
 * `{ url, change, allow, appUrl }` — `change` a shell command that changes
 * the research (its head moves), `allow` the research's
 * src/core/device-allow.ts, `appUrl` the copy of the app the bridge was
 * started for (STROM_APP_URL: a development copy, so the research's gate
 * APP_READS_APP_RECORDS_BETA is open). The research's tree: Zbyhněv Šmolíček
 * (born 1878) and his parents Bludimír (born 1862: a father of 16) and
 * Rozvita Pecivalová. A research that has had no send of the app yet (one
 * run each: the crops' mark comes with the first send). Not set (CI): skipped.
 */

interface RecordsBridge { url: string; change: string; allow: string; appUrl: string }

const FILE = process.env.STROM_E2E_APP_RECORDS_BRIDGE ?? '';
const BRIDGE: RecordsBridge | null = FILE ? JSON.parse(fs.readFileSync(FILE, 'utf8')) as RecordsBridge : null;
const APP_VERSION = (JSON.parse(fs.readFileSync('package.json', 'utf8')) as { version: string }).version;

type Allowed = { ok: true; path: string } | { ok: false; action: string };
type DeviceAllows = (m: string, p: string, b?: unknown, secret?: string) => Allowed;

const LIST = 'Hledat v matrice Hrachovec';
const DEVICE_LIST = 'Hroby v Hrachovci';
const VIEW = 'Narození v Hrachovci';
const HOUSE = 'hrachovec|12';

function run(cmd: string): void {
    execFileSync('bash', ['-c', cmd], { stdio: 'ignore', timeout: 120_000 });
}

/** The bridge asked as the app of this version asks it (the research's gate goes by the version the app says). */
async function bridgeGet(path: string): Promise<{ status: number; text: string }> {
    const res = await fetch(`${BRIDGE!.url}${path}`, { headers: { Origin: new URL(BRIDGE!.appUrl).origin, 'X-Strom-App-Version': APP_VERSION } });
    return { status: res.status, text: await res.text() };
}

const bridgeHead = async (): Promise<string> => (JSON.parse((await bridgeGet('/status')).text) as { head: string }).head;

/** The header of a GEDCOM file (its lines before the first record). */
function headerOf(ged: string): string[] {
    const lines = ged.split(/\r?\n/);
    const end = lines.findIndex((l, i) => i > 0 && l.startsWith('0 '));
    return lines.slice(0, end);
}

/** A research's older file: none of the app's records, none of their header marks. */
function withoutAppRecords(ged: string): string {
    const out: string[] = [];
    let skip = 0;
    for (const line of ged.split(/\r?\n/)) {
        const level = Number(line.slice(0, line.indexOf(' ')));
        if (skip && level >= skip) continue;
        skip = 0;
        if (/^0 @[^@]+@ _STROM_(LIST|VIEW|NOTERR)$/.test(line)) { skip = 1; continue; }
        if (/^1 _STROM_(LISTS|VIEWS|CROPS|NOTERRS) Y$/.test(line)) { skip = 2; continue; }
        if (/^\d+ _STROM_CROP /.test(line)) { skip = level + 1; continue; }
        out.push(line);
    }
    return out.join('\n');
}

/**
 * The gateway's tunnel as the research's own gateway carries it to the tree's bridge (`carry`,
 * src/core/device-gateway.ts of the research): the path judged by its allowlist, the request sent under the
 * bridge's secret with the app's origin and the device, its answer with the bridge's headers it passes on.
 * `old`: tree.ged as a research's older file (no app records, no marks; never 304).
 */
function carryToBridge(gw: FakeGateway, allows: DeviceAllows, origin: string, opts: { old: boolean; trees: string[] }): void {
    const base = new URL(BRIDGE!.url);
    const secret = base.pathname.replace(/^\/|\/$/g, '');
    gw.onTunnel = async (r: DeviceRequest, device): Promise<TunnelReply> => {
        if (r.p === 'device' || r.p.startsWith('device/')) return { s: 404, body: { code: 'device.unknown-action' } };
        const body = r.b64 !== undefined ? Buffer.from(r.b64, 'base64url') : r.b !== undefined ? Buffer.from(typeof r.b === 'string' ? r.b : JSON.stringify(r.b)) : undefined;
        let judged: unknown;
        try { judged = body ? JSON.parse(body.toString('utf8')) : undefined; } catch { judged = undefined; }
        const allowed = allows(r.m, r.p, judged);
        if (!allowed.ok) return { s: 403, body: { code: 'device.computer-only', action: allowed.action } };
        const checked = allows(r.m, r.p, judged, secret);
        if (!checked.ok) return { s: 403, body: { code: 'device.computer-only', action: checked.action } };
        const old = opts.old && checked.path === 'tree.ged';
        if (checked.path === 'tree.ged') opts.trees.push(new URLSearchParams(r.q ?? {}).toString());
        const h = Object.fromEntries(Object.entries(r.h ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
        const headers: Record<string, string> = { Origin: origin, 'X-Strom-Device': device.id };
        const version = h['x-strom-app-version']?.trim();
        if (version && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) headers['X-Strom-App-Version'] = version;
        const type = h['content-type'];
        if (body) headers['Content-Type'] = type && !/[\r\n]/.test(type) && type.length < 200 ? type : r.b64 !== undefined ? 'application/octet-stream' : 'application/json';
        const etag = h['if-none-match'];
        if (etag && !old && !/[\r\n]/.test(etag) && etag.length < 200) headers['If-None-Match'] = etag;
        if (body) headers['Content-Length'] = String(body.length);
        const q = r.q && Object.keys(r.q).length ? `?${new URLSearchParams(r.q).toString()}` : '';
        const got = await new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: Buffer }>((resolve, reject) => {
            const out = httpRequest({ host: base.hostname, port: Number(base.port), method: r.m, path: `/${secret}/${checked.path}${q}`, headers, agent: false, timeout: 120_000 }, (res) => {
                const parts: Buffer[] = [];
                res.on('data', (c: Buffer) => parts.push(c));
                res.on('end', () => resolve({ status: res.statusCode ?? 502, headers: res.headers, body: Buffer.concat(parts) }));
                res.on('error', reject);
            });
            out.on('timeout', () => out.destroy(new Error('the bridge did not answer in time')));
            out.on('error', reject);
            out.end(body);
        });
        const said: Record<string, string> = {};
        const pass = (name: string, as: string) => {
            const v = got.headers[name];
            if (typeof v === 'string') said[as] = v;
        };
        pass('content-type', 'Content-Type');
        pass('retry-after', 'Retry-After');
        if (!old) pass('etag', 'ETag');
        for (const [k, v] of Object.entries(got.headers)) {
            if (k.startsWith('x-strom-') && !k.startsWith('x-strom-pair') && typeof v === 'string') said[k.replace(/(^|-)([a-z])/g, (_m, d: string, c: string) => d + c.toUpperCase())] = v;
        }
        let bytes: Uint8Array | undefined = got.body.length ? got.body : undefined;
        if (checked.path === 'status' && got.status === 200 && bytes) {
            // statusForDevice: nothing of the computer's own (its folders, its agents, its links), the device's row added.
            const { work: _w, agents: _a, path: _p, treesRoot: _t, links: _l, linkScheme: _s, browser: _b, ...rest } = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>;
            bytes = Buffer.from(JSON.stringify({ ...rest, device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair'], others: 0 } }));
        }
        if (old && got.status === 200 && bytes) bytes = Buffer.from(withoutAppRecords(Buffer.from(bytes).toString('utf8')));
        return { s: got.status, h: said, body: bytes };
    };
}

async function seeds(page: Page): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    await page.addInitScript(() => {
        (globalThis as { __LIVE_RECONNECT_MS?: number }).__LIVE_RECONNECT_MS = 250;
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-live-motion', '0');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* no storage */ }
    });
}

async function newPage(browser: Browser, viewport: { width: number; height: number }): Promise<{ context: BrowserContext; page: Page }> {
    const context = await browser.newContext({ viewport, locale: 'en-US', reducedMotion: 'reduce', baseURL: test.info().project.use.baseURL });
    const page = await context.newPage();
    await seeds(page);
    return { context, page };
}

/** What the app's tree holds of its own records now. */
function records(page: Page): Promise<{
    lists: { id: string; name: string; personIds: string[] }[];
    views: { id: string; name: string }[];
    zbyhnev: { id: string; photo: string | null; source: { attachmentId?: string; region: { x: number; y: number; w: number; h: number } } | null };
    marks: { kind: string; persons: string[]; subject?: string }[];
    head: string | null;
}> {
    return page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const d = dm.getData();
        const z = dm.getAllPersons().find(p => p.firstName === 'Zbyhněv')!;
        return {
            lists: (d.personLists ?? []).map(l => ({ id: l.id, name: l.name, personIds: [...(l.personIds ?? [])] })),
            views: (d.tableViews ?? []).map(v => ({ id: v.id, name: v.name })),
            zbyhnev: { id: z.id, photo: z.photo ?? null, source: (z.photoSource as never) ?? null },
            marks: (d.qualityDismissed ?? []).map(m => ({ kind: m.kind, persons: [...m.persons], ...(m.subject ? { subject: m.subject } : {}) })),
            head: window.Strom.TreeManager.getActiveTreeMetadata()?.research?.head ?? null,
        };
    });
}

/** Send the open tree to the research now (the "What will be sent" preview taken), and wait for it written. */
async function sendNow(page: Page): Promise<void> {
    const before = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent?.at ?? null);
    await page.evaluate(() => window.Strom.UI.researchSendNow({ previewed: true }));
    await expect.poll(() => page.evaluate(() => {
        const s = window.Strom.TreeManager.getActiveTreeMetadata()?.research?.sent;
        return s ? `${s.state}|${s.at}` : null;
    }), { timeout: 120_000 }).toMatch(new RegExp(`^written\\|(?!${(before ?? 'none').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$)`));
}

/**
 * The tree editable (not following, on the computer or the device): the research's newer version asked for and
 * loaded as the Research menu's Load does it, its question answered Load.
 */
async function loadNewer(page: Page, head: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.pollResearchBridge());
    await page.evaluate(() => { void window.Strom.UI.researchLoadNewer(); });
    // "Load the research version?" (nothing here overwritten): Load.
    await page.locator('.modal-overlay.active').getByRole('button', { name: 'Load', exact: true }).click({ timeout: 30_000 });
    await expect.poll(async () => (await records(page)).head, { timeout: 120_000 }).toBe(head);
}

/** Tree check (errors) of the open tree. */
async function openTreeCheck(page: Page): Promise<void> {
    const treeId = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
    await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id!, section: 'errors' }), treeId);
    await expect(page.locator('#tree-health-modal')).toBeVisible();
}

const cards = (page: Page) => page.locator('#tree-canvas .person-card');

/** A phone: its Research screen first, Family downloads the tree from the research and shows it. */
async function openFamily(phone: Page): Promise<void> {
    await expect(phone.locator('#phone-research')).toBeVisible({ timeout: 60_000 });
    await phone.locator('#bb-view-family').click();
    await expect(phone.locator('#tree-container .person-card', { hasText: 'Zbyhněv' }).first()).toBeVisible({ timeout: 60_000 });
}

test.describe('the app\'s own records against a real research bridge (spec 168 U4)', () => {
    if (!BRIDGE) {
        test('lists, a saved view, a crop and "not an error" marks: computer → research → device and back', () => {
            test.skip(true, 'STROM_E2E_APP_RECORDS_BRIDGE not set');
        });
        return;
    }

    let gw: FakeGateway | null = null;
    const contexts: BrowserContext[] = [];
    test.afterEach(async () => {
        for (const c of contexts.splice(0)) await c.close().catch(() => undefined);
        await gw?.close();
        gw = null;
    });

    test('lists, a saved view, a crop and "not an error" marks: computer → research → device and back', async ({ browser }) => {
        test.setTimeout(10 * 60_000);
        const bridge = BRIDGE;
        const allows = (await import(pathToFileURL(bridge.allow).href) as { deviceAllows: DeviceAllows }).deviceAllows;
        const status = JSON.parse((await bridgeGet('/status')).text) as { features: string[]; tree: { id: string; name: string }; head: string };
        expect(status.features).toEqual(expect.arrayContaining(['app.records', 'quality.house', 'quality.dismiss', 'media.app']));
        // A research that has not had the app's crops yet: no mark of them (D1), lists and views marked (the gate open).
        let ged = (await bridgeGet('/tree.ged?images=ref&media=app')).text;
        expect(headerOf(ged)).toEqual(expect.arrayContaining(['1 _STROM_LISTS Y', '1 _STROM_VIEWS Y']));
        expect(headerOf(ged)).not.toContain('1 _STROM_CROPS Y');

        // ── 1. The computer: the research opened as `strom start` opens it to work in (?import-url=, not following), its own records made and sent. ──
        const pc = await newPage(browser, { width: 1440, height: 900 });
        contexts.push(pc.context);
        const page = pc.page;
        await page.goto(`/strom.html?import-url=${encodeURIComponent(`${bridge.url}/tree.ged`)}`);
        await expect(cards(page).filter({ hasText: 'Zbyhněv' }).first()).toBeVisible({ timeout: 60_000 });
        await expect.poll(async () => (await records(page)).head, { timeout: 60_000 }).toBe(status.head);
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const id = tm.getActiveTreeId()!;
            tm.patchResearchLink(id, { sendMode: 'manual' });
            localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ modeAsked: true, skipPreview: true, placesOffer: 'done' }));
        });

        let got: Awaited<ReturnType<typeof records>>;
        const made = await page.evaluate(({ list, view }) => {
            const dm = window.Strom.DataManager;
            const by = (n: string) => dm.getAllPersons().find(p => p.firstName === n)!;
            const z = by('Zbyhněv');
            const b = by('Bludimír');
            const l = dm.createPersonList({ name: list, dynamic: false, personIds: [z.id, b.id], checklist: true })!;
            const v = {
                id: `tv-e2e-${Date.now().toString(36)}`, name: view, rowType: 'persons', columns: [{ id: 'name' }, { id: 'bDate', width: 120 }],
                pinned: 1, collapsedGroups: [], coverageRow: false, filter: { op: 'and', items: [] }, sort: [{ col: 'bDate', dir: 1 }],
                updated: new Date().toISOString(),
            };
            dm.saveTableView(v as never);
            // A wedding photo (900 × 600, four coloured quarters) and Zbyhněv's portrait cut from its centre.
            const draw = (w: number, h: number, sx: number, sw: number, out: number) => {
                const src = document.createElement('canvas');
                src.width = w; src.height = h;
                const x = src.getContext('2d')!;
                const fill = (col: string, l: number, t: number) => { x.fillStyle = col; x.fillRect(l, t, w / 2, h / 2); };
                fill('#c0392b', 0, 0); fill('#2980b9', w / 2, 0); fill('#27ae60', 0, h / 2); fill('#f1c40f', w / 2, h / 2);
                if (!out) return src.toDataURL('image/jpeg', 0.8);
                const c = document.createElement('canvas');
                c.width = out; c.height = out;
                c.getContext('2d')!.drawImage(src, sx, 0, sw, h, 0, 0, out, out);
                return c.toDataURL('image/jpeg', 0.8);
            };
            const original = draw(900, 600, 0, 0, 0);
            const portrait = draw(900, 600, 150, 600, 256);
            const att = dm.addAttachment(z.id, { name: 'svatba-hrachovec.jpg', mimeType: 'image/jpeg', dataUrl: original, sizeBytes: Math.round(original.length * 0.75) })!;
            dm.updatePerson(z.id, { photo: portrait, photoSource: { attachmentId: att.id, region: { x: 150 / 900, y: 0, w: 600 / 900, h: 1 } } } as never);
            return { listId: l.id, viewId: v.id, attachmentId: att.id };
        }, { list: LIST, view: VIEW });

        // The finding "father too young" marked not an error in the Tree check, as a person does it.
        await openTreeCheck(page);
        const group = page.locator('#health-errors .vq-group[data-type="fatherTooYoung18"]');
        await expect(group).toHaveCount(1);
        if (!await group.locator('.vq-dismiss').first().isVisible()) await group.locator('.vq-group-head').click();
        await group.locator('.vq-dismiss').first().click();
        await expect(page.locator('#health-errors .vq-group[data-type="fatherTooYoung18"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        // A house's finding (no people): its mark by its subject alone (quality.house).
        await page.evaluate((house) => {
            window.Strom.DataManager.dismissQualityFinding({ kind: 'houseNoLocation', persons: [], subject: house, at: new Date().toISOString() } as never, 'Hrachovec 12');
        }, HOUSE);
        await page.evaluate(() => window.Strom.UI.pollResearchBridge());
        // Both marks in the research's /quality (the device reads them there).
        await expect.poll(async () => {
            const q = JSON.parse((await bridgeGet('/quality')).text) as { dismissed: { kind: string; persons: string[]; subject?: string }[] };
            return q.dismissed.map(d => `${d.kind}:${d.persons.join(',')}:${d.subject ?? ''}`).sort();
        }, { timeout: 60_000 }).toEqual([`fatherTooYoung18:${'P0001,P0002'}:`, `houseNoLocation::${HOUSE}`].sort());

        await sendNow(page);
        // Sent: the portrait and its crop stay here as they were.
        got = await records(page);
        expect(got.zbyhnev.photo).toBeTruthy();
        expect(got.zbyhnev.source?.region.w).toBeCloseTo(600 / 900, 3);
        ged = (await bridgeGet('/tree.ged?images=ref&media=app')).text;
        // The marks of the header (the crops' only now, after a send that marked them: D1), the records as sent.
        expect(headerOf(ged)).toEqual(expect.arrayContaining(['1 _STROM_LISTS Y', '1 _STROM_VIEWS Y', '1 _STROM_CROPS Y']));
        expect(ged).toContain(`1 _STROM_ID ${made.listId}`);
        expect(ged).toContain(`1 _STROM_ID ${made.viewId}`);
        expect(ged).toMatch(/^2 _STROM_CROP 0\.1667,0\.0000,0\.6667,1\.0000$/m);
        // "Not an error" stays in /quality alone: the research gives back no _STROM_NOTERR (V5).
        expect(ged).not.toMatch(/_STROM_NOTERR/);
        // The research's own file for other programs carries none of them.
        const plain = (await bridgeGet('/tree.ged')).text;
        expect(plain).not.toMatch(/_STROM_CROP /);

        // ── 2. The device: its first open through the gateway carried to the same bridge. ──
        gw = await startDeviceGateway();
        gw.trees = [{ id: status.tree.id, name: status.tree.name, archive: false }];
        gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
        const carried = { old: false, trees: [] as string[] };
        carryToBridge(gw, allows, new URL(bridge.appUrl).origin, carried);
        const dev = await newPage(browser, { width: 390, height: 844 });
        contexts.push(dev.context);
        const phone = dev.page;
        await phone.goto(gw.pairCode().url);
        await expect(phone.locator('#device-boot')).toHaveCount(0, { timeout: 60_000 });
        await openFamily(phone);
        expect(carried.trees[0]).toMatch(/images=ref/);
        expect(carried.trees[0]).toMatch(/media=app/);
        // The device's tree holds what the computer made (the same ids), its marks read from /quality.
        await expect.poll(async () => (await records(phone)).marks.length, { timeout: 30_000 }).toBe(2);
        got = await records(phone);
        expect(got.lists.map(l => l.id)).toContain(made.listId);
        expect(got.views.map(v => v.id)).toContain(made.viewId);
        expect(got.zbyhnev.source?.region.w).toBeCloseTo(600 / 900, 3);
        expect(got.marks.find(m => m.kind === 'houseNoLocation')).toMatchObject({ persons: [], subject: HOUSE });

        // The list in the menu: the phone's More, Lists of people, the list's row.
        await phone.locator('#bb-view-more').click();
        await expect(phone.locator('#sheet-lists')).toBeVisible();
        await phone.locator('#sheet-lists').click();
        await expect(phone.locator('#person-lists-modal .pl-row', { hasText: LIST })).toBeVisible();
        await phone.keyboard.press('Escape');
        await expect(phone.locator('#person-lists-modal')).toHaveCount(0);

        // The saved view of the table, as on the computer.
        await phone.locator('#bb-view-table').click();
        await expect(phone.locator('#table-container .tv-view-btn')).toBeVisible({ timeout: 30_000 });
        await phone.evaluate((id) => window.Strom.UI.openTableView(id), made.viewId);
        await expect(phone.locator('#table-container .tv-view-name')).toHaveText(VIEW, { timeout: 30_000 });

        // The finding marked on the computer is not shown; the mark is among the marked ones.
        await openTreeCheck(phone);
        await expect(phone.locator('#health-errors .vq-group[data-type="fatherTooYoung18"]')).toHaveCount(0);
        await expect(phone.locator('#health-errors .vq-dismissed-head')).toBeVisible();
        await phone.keyboard.press('Escape');

        // The whole photo the portrait is cut from, and the crop's editor at the person's page.
        await phone.evaluate((id) => window.Strom.UI.showPersonPage(id as never), got.zbyhnev.id);
        const pp = phone.locator('#person-page-modal');
        await expect(pp).toBeVisible();
        await pp.locator('.pp-portrait').click();
        const sw = phone.locator('#image-viewer-whole');
        await expect(sw).toBeVisible();
        await sw.getByRole('button', { name: 'Whole photo' }).click();
        await expect.poll(() => phone.locator('#attachment-overlay-img').evaluate(el => {
            const i = el as HTMLImageElement;
            return i.complete ? `${i.naturalWidth}x${i.naturalHeight}` : '';
        })).toBe('900x600');
        await phone.keyboard.press('Escape');
        await pp.locator('.pp-more').click();
        await pp.locator('[data-pp-menu="crop"]').click();
        const editor = phone.locator('.pe-overlay');
        await expect(editor).toBeVisible();
        await phone.keyboard.press('+');
        await phone.keyboard.press('Enter');
        await expect(editor).toHaveCount(0);
        await expect.poll(async () => (await records(phone)).zbyhnev.source?.region.w ?? 0).toBeLessThan(0.66);

        // ── 3. A change on the device (a new list, the crop above) sent, the computer has it. ──
        const deviceList = await phone.evaluate(({ name }) => {
            const dm = window.Strom.DataManager;
            const r = dm.getAllPersons().find(p => p.firstName === 'Rozvita')!;
            return dm.createPersonList({ name, dynamic: false, personIds: [r.id] })!.id;
        }, { name: DEVICE_LIST });
        const deviceCrop = (await records(phone)).zbyhnev.source!.region;
        await phone.evaluate(() => {
            const tm = window.Strom.TreeManager;
            const id = tm.getActiveTreeId()!;
            localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ ...JSON.parse(localStorage.getItem(`strom-research-auto:${id}`) ?? '{}'), modeAsked: true, skipPreview: true, placesOffer: 'done' }));
        });
        await sendNow(phone);
        ged = (await bridgeGet('/tree.ged?images=ref&media=app')).text;
        expect(ged).toContain(`1 _STROM_ID ${deviceList}`);
        const headAfterDevice = await bridgeHead();
        await loadNewer(page, headAfterDevice);
        await expect.poll(async () => (await records(page)).head, { timeout: 120_000 }).toBe(headAfterDevice);
        await expect.poll(async () => (await records(page)).lists.map(l => l.name).sort(), { timeout: 60_000 }).toEqual([DEVICE_LIST, LIST].sort());
        got = await records(page);
        expect(got.zbyhnev.source?.region.w).toBeCloseTo(deviceCrop.w, 3);
        expect(got.views.map(v => v.id)).toContain(made.viewId);

        // ── 4. A research's older tree.ged (no marks, no records): nothing goes, on the device nor the computer. ──
        carried.old = true;
        await page.route(`${bridge.url}/tree.ged**`, async (route) => {
            const res = await route.fetch();
            await route.fulfill({ response: res, body: withoutAppRecords(await res.text()), headers: { ...res.headers(), etag: '' } });
        });
        run(bridge.change);
        const headOld = await bridgeHead();
        expect(headOld).not.toBe(headAfterDevice);
        await loadNewer(page, headOld);
        got = await records(page);
        expect(got.lists.map(l => l.name).sort()).toEqual([DEVICE_LIST, LIST].sort());
        expect(got.views.map(v => v.id)).toContain(made.viewId);
        expect(got.zbyhnev.source?.region.w).toBeCloseTo(deviceCrop.w, 3);
        expect(got.marks).toHaveLength(2);

        const asked = carried.trees.length;
        await loadNewer(phone, headOld);
        expect(carried.trees.length).toBeGreaterThan(asked);
        got = await records(phone);
        expect(got.lists.map(l => l.name).sort()).toEqual([DEVICE_LIST, LIST].sort());
        expect(got.views.map(v => v.id)).toContain(made.viewId);
        expect(got.zbyhnev.source?.region.w).toBeCloseTo(deviceCrop.w, 3);
        expect(got.marks).toHaveLength(2);
    });
});
