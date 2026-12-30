import { test, expect, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * What a paired device does as the computer does (spec 157, U4a), through the fake gateway: the research's pictures
 * of a house come through the tunnel (K3.4).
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
        '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@',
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

let gw: FakeGateway;
test.beforeEach(async () => { gw = await startDeviceGateway(); });
test.afterEach(async () => { await gw.close(); });

function research(o: { features?: string[]; bridge?: boolean; more?: FakeGateway['onTunnel'] } = {}): void {
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = fakeGlance({ id: PYCH, name: NAME });
    gw.agent = { start: true, bridge: o.bridge !== false };
    gw.features = o.features ?? [];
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
});
