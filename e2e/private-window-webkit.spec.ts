import { test, expect, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { webkit } from 'playwright';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen, card } from './helpers.js';
import { poll, fakeBridge, fakeMaterial, materialFile, openResearch, MATERIAL_FEATURES, BRIDGE, UUID } from './research-bridge.js';
import { startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * WebKit's temporary storage, as Safari's private window has it: IndexedDB
 * refuses a Blob (UnknownError) and takes an ArrayBuffer. Playwright's own
 * WebKit context is such a storage. The photos chosen on a phone (the device's
 * queue) and the previews of the research's materials are kept as their bytes
 * and type there, and come back after a reload. WebKit runs where it is
 * installed (`npx playwright install webkit`); CI installs Chromium only, so
 * there it skips. Invented data only (the Pýchavkovi of Mlýnky, the computer
 * Pracovna; the Fíšeks of the fake research).
 */
const hasWebkit = (() => { try { return existsSync(webkit.executablePath()); } catch { return false; } })();
test.skip(!hasWebkit, 'WebKit is not installed here');
test.use({ browserName: 'webkit' });

/** How this context's IndexedDB takes a Blob and an ArrayBuffer (the premise of the tests). */
async function storageTakes(page: Page): Promise<{ blob: string; buffer: string }> {
    return page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const r = indexedDB.open('strom-e2e-probe', 1);
            r.onupgradeneeded = () => r.result.createObjectStore('s');
            r.onsuccess = () => resolve(r.result);
            r.onerror = () => reject(r.error);
        });
        const put = (v: unknown) => new Promise<string>((resolve) => {
            const rq = db.transaction('s', 'readwrite').objectStore('s').put(v, 'k');
            rq.onsuccess = () => resolve('ok');
            rq.onerror = () => resolve(rq.error?.name ?? 'error');
        });
        const out = { blob: await put(new Blob([new Uint8Array([1, 2, 3])])), buffer: await put(new Uint8Array([1, 2, 3]).buffer) };
        db.close();
        return out;
    });
}

test.describe('a phone in a private window (device queue)', () => {
    const TREE = '7c3e1f20-5a4b-4d6e-9f80-1a2b3c4d5e6f';
    const HEAD = '5d2e8a7c1b94';
    const PNG = readFileSync('e2e/fixtures/avatar.png');
    const photo = (name: string, n: number) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`mlynky-${n}`)]) });
    const ACCEPTS = {
        mode: 'research', sync: { auto: 'off' }, sources: true, verified: true,
        media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } },
    };
    const GED = [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 20 NOV 2026',
        `1 _STROM_TREE ${TREE}`, `1 _STROM_HEAD ${HEAD}`, '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', '1 NOTE Pýchavkovi z Mlýnků',
        '0 @P0001@ INDI', '1 NAME Bonifác /Pýchavka/', '1 SEX M', '1 REFN P0001', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Holubinka /Ryzcová/', '1 SEX F', '1 REFN P0002', '2 TYPE strom-research', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Hřibík /Pýchavka/', '1 SEX M', '1 REFN P0003', '2 TYPE strom-research', '1 FAMC @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
        '0 TRLR',
    ].join('\n');
    let gw: FakeGateway;

    function bridge(req: DeviceRequest, device: { id: string; name: string; kind: string }): TunnelReply | undefined {
        if (req.tree !== TREE) return { s: 404, body: { code: 'tree.unknown' } };
        if (req.p === 'status') {
            return { s: 200, body: {
                ok: true, tree: { id: TREE, name: 'Pýchavkovi z Mlýnků' }, head: HEAD, links: ['send', 'open', 'live', 'app', 'setup'], accepts: ACCEPTS,
                inbox: { trees: [], material: 0 }, lastIntake: null, sends: [], waiting: [], features: ['device.gateway', 'material.list'],
                device: { id: device.id, name: device.name, kind: device.kind, actions: ['device.rename', 'device.unpair', 'media.put'] },
            } };
        }
        if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: GED };
        return undefined;
    }

    test.beforeEach(async () => {
        gw = await startDeviceGateway();
        gw.trees = [{ id: TREE, name: 'Pýchavkovi z Mlýnků', archive: false }];
        gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
        gw.onTunnel = bridge;
    });
    test.afterEach(async () => { await gw.close(); });
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

    const connected = (page: Page) => page.waitForFunction(() =>
        (globalThis as { __stromDevice?: { connection(): { state: string } | null } }).__stromDevice?.connection()?.state === 'connected');

    test('photos chosen and not handed over yet come back after a reload', async ({ page }) => {
        const fixed = new Date('2026-11-24T10:00:00Z').getTime();
        await page.clock.setFixedTime(fixed);
        gw.clockOffsetMs = fixed - Date.now();
        await seedResearchPromoSeen(page);
        await seedWhatsNewSeen(page);
        await seedSetting(page, 'fileCopyReminders', false);
        await seedSetting(page, 'onThisDay', false);
        await page.addInitScript(() => {
            try {
                localStorage.setItem('strom-tour-offered', '1');
                localStorage.setItem('strom.map.timeTipSeen', '1');
            } catch { /* none */ }
        });
        await page.goto(gw.pairCode().url);
        await expect(page.locator('.toolbar')).toBeVisible();
        expect(await storageTakes(page)).toEqual({ blob: 'UnknownError', buffer: 'ok' });
        await connected(page);
        await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 15000 });
        await expect(card(page, 'Hřibík')).toBeVisible();
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { sendMode: 'manual' });
        });
        await poll(page);

        await page.evaluate(() => window.Strom.UI.showBatchDialog());
        const dlg = page.locator('#batch-modal .batch-dialog');
        await expect(dlg).toBeVisible();
        await dlg.locator('#batch-input-gallery').setInputFiles([photo('IMG_2037.png', 2), photo('IMG_2038.png', 3)]);
        const cells = dlg.locator('.batch-grid .batch-cell:not(.batch-cell-add)');
        await expect(cells).toHaveCount(2);
        // Kept as bytes in the device's queue.
        await expect.poll(() => page.evaluate(async () => {
            const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('strom-device'); r.onsuccess = () => resolve(r.result); });
            const all = await new Promise<unknown[]>((resolve) => { const r = db.transaction('queue').objectStore('queue').getAll(); r.onsuccess = () => resolve(r.result); });
            db.close();
            return all.flatMap(e => ((e as { photos?: { bytes?: unknown; name: string }[] }).photos ?? []).map(p => `${p.name}:${p.bytes instanceof ArrayBuffer}`));
        })).toEqual(['IMG_2037.png:true', 'IMG_2038.png:true']);

        await page.reload();
        await connected(page);
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showBatchDialog());
        await expect(cells).toHaveCount(2);
        await expect(dlg.locator('.batch-grid-count')).toContainText('2 photos');
        await expect(cells.locator('img').first()).toHaveAttribute('src', /^blob:/);
        // The picture itself came back: drawn at its size.
        await expect.poll(() => cells.locator('img').first().evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    });
});

test.describe('the research\'s material previews in a private window', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('a preview is kept as its bytes and shown again after a reload without asking the research', async ({ page }) => {
        const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
            media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
        const material = fakeMaterial({ files: [materialFile(1, { persons: ['P0003'] })], batches: [], people: { P0003: 'Jan Fíšek' } });
        await fakeBridge(page, { accepts: MEDIA_ACCEPTS, features: MATERIAL_FEATURES, material });
        await openResearch(page, { media: true });
        expect(await storageTakes(page)).toEqual({ blob: 'UnknownError', buffer: 'ok' });
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
        await poll(page);
        const win = page.locator('#materials-modal');
        const open = async () => {
            await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
            await expect(win).toBeVisible();
            await expect(win.locator('.mw-canvas .mw-tile img')).toHaveCount(1);
        };
        await open();
        expect(material.thumbAsks.length).toBeGreaterThan(0);
        const thumbsKept = () => page.evaluate(async () => {
            const db = await new Promise<IDBDatabase>((resolve) => { const r = indexedDB.open('strom-materials'); r.onsuccess = () => resolve(r.result); });
            if (!db.objectStoreNames.contains('thumbs')) { db.close(); return []; }
            const all = await new Promise<unknown[]>((resolve) => { const r = db.transaction('thumbs').objectStore('thumbs').getAll(); r.onsuccess = () => resolve(r.result); });
            db.close();
            return all.map(r => (r as { data?: unknown }).data instanceof ArrayBuffer);
        });
        await expect.poll(thumbsKept).toEqual([true]);
        const asked = material.thumbAsks.length;

        await page.reload();
        await expect(card(page, 'Jan')).toBeVisible();
        await poll(page);
        await open();
        expect(material.thumbAsks.length).toBe(asked);
    });
});
