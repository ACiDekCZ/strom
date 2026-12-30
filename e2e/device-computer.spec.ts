import { test, expect, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * What a paired device does as the computer does (spec 157, U4a), through the fake gateway: the research's pictures
 * of a house come through the tunnel (K3.4); a source is read again from its original after its question (K3.5); a
 * person's originals are not sent from here, and those that wait stay (K3.6); places are looked up from a phone (K3.7).
 * Invented data only (the Pýchavkovi of Mlýnky, the computer Pracovna).
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';
const HOUSE = 'mlynky|16';
const SHA = 'c'.repeat(64);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

function ged(): string {
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
        '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '2 PLAC Mlýnky', '2 ADDR čp. 16', '1 REFN P0001', '1 FAMS @F0001@',
        '1 SOUR @S0001@',
        '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@',
        '0 @S0001@ SOUR', '1 TITL Matrika Mlýnky 1851', '1 REFN S0001', '1 TEXT Jan Pýchavka, čp. 16', '1 _STROM_READ research', '1 _STROM_ORIG Y',
        '0 TRLR',
    ].join('\n');
}

const HOUSE_ROW = {
    id: 'A0001', key: HOUSE, place: { key: 'mlynky', id: 'L0001', name: 'Mlýnky' }, house: '16', persons: 1,
    years: { from: 1851, to: 1851 }, state: 'done', at: '2026-11-20T09:00:00Z',
    summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
};
const HOUSE_DETAIL = {
    ...HOUSE_ROW, rev: 'r1', unknown: [], passed: [], maps: [], manual: [], archiveOnly: [], sensitive: [], same: [], materials: [],
    numbers: [], timeline: [], holders: [], residents: [],
    look: { text: 'Zděné stavení do návsi.', images: [{ url: 'https://archiv.example/foto/16', license: 'CC BY 4.0', credit: 'Archiv Mlýnky',
        file: 'I0007', sha: SHA, mime: 'image/png', house: true }] },
};

const READS = {
    read: { ready: true, readers: 2, types: ['image/jpeg', 'image/png', 'application/pdf'], max: 20 * 1024 * 1024, pages: 10, langs: ['cs', 'en', 'de'] },
};
const MEDIA = { media: { max: 500 * 1024 * 1024, region: true } };
const READ_ID = 'D20261230110000-a1b2';

let gw: FakeGateway;
test.beforeEach(async () => { gw = await startDeviceGateway(); });
test.afterEach(async () => { await gw.close(); });

function research(o: { features?: string[]; bridge?: boolean; accepts?: Record<string, unknown>; more?: FakeGateway['onTunnel'] } = {}): void {
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = fakeGlance({ id: PYCH, name: NAME });
    gw.agent = { start: true, bridge: o.bridge !== false };
    gw.features = o.features ?? [];
    gw.statusExtra = o.accepts ? { accepts: o.accepts } : {};
    gw.onTunnel = (req, device): TunnelReply | undefined | Promise<TunnelReply | undefined> => {
        if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
        return o.more?.(req, device);
    };
}

async function paired(page: Page): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    // A phone starts at the Research screen: the tree is read when it is opened.
    await page.locator('#bb-view-family').click();
    await page.waitForFunction(() => Object.keys(window.Strom.DataManager.getData().persons).length > 0);
}

test.describe('a phone (en)', () => {
    test.use({ locale: 'en-US', viewport: { width: 390, height: 844 } });

    test('a house\'s stored picture comes through the gateway (K3.4)', async ({ page }) => {
        research({
            features: ['house', 'house.look', 'device.houses', 'material.list', 'material.thumb'],
            more: req => req.m !== 'GET' ? undefined
                : req.p === 'houses' ? { s: 200, body: { rev: 'r1', houses: [HOUSE_ROW] } }
                    : decodeURIComponent(req.p) === `houses/${HOUSE}` || req.p === 'houses/A0001' ? { s: 200, body: HOUSE_DETAIL }
                        : req.p === `media/${SHA}` ? { s: 200, h: { 'Content-Type': 'image/png' }, body: PNG } : undefined,
        });
        await paired(page);
        await page.evaluate(k => window.Strom.UI.openHousePage(k), HOUSE);
        const win = page.locator('#house-page-modal');
        await expect(win).toBeVisible();
        await expect.poll(() => gw.tunnelled.some(r => r.p === `media/${SHA}`)).toBe(true);
        await expect.poll(() => win.locator('img[src^="blob:"]').evaluateAll(l => l.some(i => (i as HTMLImageElement).naturalWidth > 0))).toBe(true);
    });

    const openSource = (page: Page) => page.evaluate(() => {
        const id = (Object.values(window.Strom.DataManager.getData().sources).find((x: any) => x.refn === 'S0001') as any).id;
        window.Strom.UI.showSourceViewer(id, null);
    });
    const writes = () => gw.tunnelled.filter(r => r.m !== 'GET' && !/^(?:status|device\/)/.test(r.p)).map(r => `${r.m} ${r.p}`);

    test('a source is read again after its question, once (K3.5); reading a new file stays on the computer', async ({ page }) => {
        research({
            features: ['read.now', 'read.source'], accepts: READS,
            more: req => req.m === 'POST' && req.p === 'sources/read' ? { s: 202, body: { id: READ_ID } } : undefined,
        });
        await paired(page);
        await openSource(page);
        const again = page.locator('#source-viewer-read-again');
        await expect(again).toHaveText(/Read again…/);
        await expect(again.locator('.research-ai-badge')).toHaveCount(1);
        await again.click();
        // The question first: nothing is asked of the agent until "Read".
        const d = page.locator('#read-document-modal');
        await expect(d.locator('#read-title')).toHaveText('Read the source again');
        expect(writes()).toEqual([]);
        await d.locator('[data-act="read"]').click();
        await expect.poll(writes).toEqual(['POST sources/read']);
        await expect(d.locator('#read-title')).toHaveText('Reading again');
        expect(writes()).toEqual(['POST sources/read']);
        expect(await page.evaluate(() => window.Strom.UI.readDocumentAccepts())).toBeNull();
    });

    test('without the agent through the bridge: no "Read again…", the sentence of the computer', async ({ page }) => {
        research({ features: ['read.now', 'read.source'], accepts: READS, bridge: false });
        await paired(page);
        await openSource(page);
        await expect(page.locator('#source-viewer-modal')).toBeVisible();
        await expect(page.locator('#source-viewer-read-again')).toHaveCount(0);
        await expect(page.locator('#source-viewer-modal')).toContainText('Reading again works in the app on the computer with the research.');
    });

    test('a person\'s originals are neither offered nor sent; one that waits stays, with where it goes from (K3.6)', async ({ page }) => {
        research({ accepts: MEDIA });
        await paired(page);
        const jan = await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.refn === 'P0001') as any).id);
        expect(await page.evaluate(() => window.Strom.UI.materialAvailable())).toBe(false);
        // An original left waiting from before.
        await page.evaluate(([id, sha]) => new Promise<void>(resolve => {
            const treeId = window.Strom.DataManager.getCurrentTreeId();
            const req = indexedDB.open('strom-originals');
            req.onsuccess = () => {
                const tx = req.result.transaction('originals', 'readwrite');
                tx.objectStore('originals').put({ sha256: sha, treeId, researchId: '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d', name: 'krest.jpg', mimeType: 'image/jpeg',
                    bytes: 3, blob: new Blob(['abc']), personId: id, orientation: 1, addedAt: Date.now() - 4 * 86_400_000, attempts: 0 }, `${treeId}:${sha}`);
                tx.oncomplete = () => { req.result.close(); resolve(); };
            };
        }), [jan, 'd'.repeat(64)]);
        await page.reload();
        await page.locator('#bb-view-family').click();
        await page.waitForFunction(() => Object.keys(window.Strom.DataManager.getData().persons).length > 0);
        // A new file: its preview goes to the tree, its original nowhere.
        const outcome = await page.evaluate(async id => {
            const ui = window.Strom.UI;
            const file = new File([new Uint8Array([1, 2, 3, 4])], 'novy.jpg', { type: 'image/jpeg' });
            const original = await ui.prepareOriginal(file, 'novy.jpg');
            const out = await ui.queueOriginal(original, file, { personId: id });
            await ui.researchOriginalsKick(true);
            return { out, state: ui.mediaStateOf({ sha: original.sha256, bytes: 4, personId: id }) };
        }, jan);
        expect(outcome).toEqual({ out: 'notTaken', state: { kind: 'previewOnly', why: 'device' } });
        await page.evaluate(() => window.Strom.UI.showOriginalsQueue());
        const row = page.locator('#media-queue-row');
        await expect(row.locator('.media-queue-item')).toHaveCount(1);
        await expect(row).toContainText('krest.jpg');
        await expect(row.locator('.media-queue-device')).toContainText('sent from the app on the computer with the research');
        await expect(row.locator('.media-queue-send')).toHaveCount(0);
        // Drawn before the device was known: the sentence comes once it is.
        await row.locator('.media-queue-device').evaluate(e => e.remove());
        await page.evaluate(() => window.Strom.UI.refreshDeviceModeUi());
        await expect(row.locator('.media-queue-device')).toHaveCount(1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        expect(gw.tunnelled.filter(r => r.m === 'PUT' || r.p.startsWith('media/'))).toEqual([]);
    });

    const PLACES = { rev: 'p1', places: {}, forms: {}, queue: { queued: 0, running: 0 }, counts: { offMap: 1, placed: 0, proposed: 0, unlocated: 0 } };
    const openPlaces = async (page: Page) => {
        // Its places are those of the tree drawn: right after the data come nothing is drawn yet, and it does not open.
        await expect(async () => {
            await page.evaluate(() => { if (!document.getElementById('places-modal')) window.Strom.UI.showPlacesManager(); });
            await expect(page.locator('#places-modal')).toBeVisible({ timeout: 500 });
        }).toPass({ timeout: 15000 });
    };

    test('a place is looked up from a phone through the gateway, once (K3.7); its line fits', async ({ page }) => {
        // Its queue, as the research tells it after each step.
        let queued = false;
        research({
            features: ['places.identify'],
            more: req => req.p.split('?')[0] === 'places' ? { s: 200, body: { ...PLACES, rev: `p-${queued}`, forms: queued ? { 'Mlýnky': { state: 'queued' } } : {}, queue: { queued: queued ? 1 : 0, running: 0 } } }
                : req.p === 'places/identify' ? (queued = !queued, { s: 200, body: { queued: queued ? 1 : 0, tasks: [], skipped: [], queue: { queued: queued ? 1 : 0, running: 0 } } }) : undefined,
        });
        await paired(page);
        await openPlaces(page);
        const look = page.locator('#places-modal .place-look.is-research').first();
        await expect(look).toBeVisible();
        expect(writes()).toEqual([]);
        await look.click();
        await expect.poll(writes).toEqual(['POST places/identify']);
        await expect(page.locator('#places-modal .place-row[data-state="queued"]')).toHaveCount(1);
        expect(writes()).toEqual(['POST places/identify']);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
        expect(await page.locator('#places-modal .modal-content').evaluate(c => c.scrollWidth - c.clientWidth)).toBeLessThanOrEqual(0);
        // Undo takes it out of the queue again: one more request, nothing twice.
        await page.locator('.toast').getByText('Undo', { exact: true }).click();
        await expect(page.locator('#places-modal .place-row[data-state="queued"]')).toHaveCount(0);
        expect(writes()).toEqual(['POST places/identify', 'POST places/identify']);
    });

    test('a gateway that keeps places on the computer: after its refusal no step, the sentence of the computer', async ({ page }) => {
        research({
            features: ['places.identify'],
            more: req => req.p.split('?')[0] === 'places' ? { s: 200, body: PLACES }
                : req.p === 'places/identify' ? { s: 403, body: { code: 'device.computer-only' } } : undefined,
        });
        await paired(page);
        await openPlaces(page);
        await page.locator('#places-modal .place-look.is-research').first().click();
        await expect.poll(writes).toEqual(['POST places/identify']);
        await expect(page.locator('#places-modal .place-look')).toHaveCount(0);
        await expect(page.locator('.toast').first()).toContainText('Only on the computer with the research.');
        await expect(page.locator('#places-modal')).toContainText('Look up and check work on the computer');
    });
});
