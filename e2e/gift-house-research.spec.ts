import { test, expect, Page, Route, Browser, Download } from '@playwright/test';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { BRIDGE, FakeBridge, fakeBridge, openResearch, poll } from './research-bridge.js';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';

/**
 * The research's houses in a gift's app (1220): made while the research runs, the app's file carries the houses'
 * location, timeline and holders as outputs show them, and the gift's app (no research of its own) shows them on the
 * house page and places the house on the map by the research's location; nothing of the research's work (its
 * materials, tasks). While the research does not run, the guide's one sentence says the houses' locations and
 * results stay out. Invented data, a mocked bridge.
 */

const KEY = 'belokamen|16';
const BUILT = 'Farmhouse built after the farm was divided';
const HOLDER = 'Svatobor Prouzal';
const MATERIAL = 'Land register extract';

/** The research's house: done, a location of its own (the tree has none), a timeline, a holder and a material. */
async function serveHouses(page: Page, b: FakeBridge): Promise<void> {
    const row = {
        id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16',
        persons: 2, years: { from: 1820, to: 1850 }, state: 'done',
        summary: { events: 1, holders: 1, residents: 0, unknown: 0, materials: 1, passed: 0 },
    };
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, async (route: Route) => {
        if (b.down) return route.abort('connectionrefused');
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: 'r1', houses: [row] }) });
    });
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), async (route: Route) => {
        if (b.down) return route.abort('connectionrefused');
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({
            ...row, numbers: [], location: { lat: 49.51, lon: 15.21, confirmed: true, sources: [] },
            timeline: [{ id: 'e1', kind: 'built', date: '1830', text: BUILT, sources: [] }],
            holders: [{ id: 'h1', name: HOLDER, from: '1845', to: '1890', how: 'inheritance', sources: [] }],
            residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], sensitive: [], same: [], persons: [],
            materials: [{ id: 'M0001', name: `${MATERIAL}.pdf`, title: MATERIAL, kind: 'document', mime: 'application/pdf' }],
        }) });
    });
}

async function setup(page: Page): Promise<FakeBridge> {
    await page.setViewportSize({ width: 1440, height: 900 });
    const b = await fakeBridge(page, {
        features: ['house', 'house.material'],
        statusExtra: { houses: { on: true, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    await serveHouses(page, b);
    await openResearch(page);
    // Josef and his son Jan born in Bělokamen čp. 16 (long ago): a house of two generations, no location in the tree.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820', deathDate: '1890' } as never);
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850', deathDate: '1912' } as never);
        }
    });
    await poll(page);
    return b;
}

/** The entries of a ZIP (stored or deflated), by path. */
function readZip(buf: Buffer): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    let eocd = buf.length - 22;
    while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        const method = buf.readUInt16LE(at + 10);
        const csize = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(dataAt, dataAt + csize);
        out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
        at += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

/** The guide for Jan straight to step 4 (the app alone, quicker). */
async function guideAtParts(page: Page) {
    await page.evaluate(() => {
        const jan = Object.values(window.Strom.DataManager.getData().persons).find(p => p.firstName === 'Jan')!;
        window.Strom.UI.showGiftTree({ personId: jan.id });
    });
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    return dialog;
}

/** Create the package; the app's file as it was written. */
async function createApp(page: Page): Promise<string> {
    const dialog = page.locator('#gift-modal');
    await dialog.locator('#gift-nav [data-step="6"]').click();
    const downloaded = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.locator('#gift-next').click();
    const download: Download = await downloaded;
    await expect(dialog.locator('.gift-run[data-phase="done"]')).toBeVisible({ timeout: 60_000 });
    const zip = readZip(readFileSync((await download.path())!));
    const app = [...zip.entries()].find(([p]) => p.endsWith('(app).html'));
    expect(app).toBeTruthy();
    return app![1].toString('utf8');
}

async function openFile(browser: Browser, html: string): Promise<Page> {
    const path = join(mkdtempSync(join(tmpdir(), 'gift-house-')), 'gift.html');
    writeFileSync(path, html);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    await page.goto(pathToFileURL(path).href);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

test.describe('the research\'s houses in a gift\'s app (1220)', () => {
    test('the research runs: the app\'s file carries the house\'s location, timeline and holder; the gift\'s app shows them', async ({ page, browser }) => {
        test.setTimeout(120_000);
        await setup(page);
        const dialog = await guideAtParts(page);
        await expect(dialog.locator('.gift-research-off')).toHaveCount(0);
        // The house's location from the research: the switch "House location in outputs" is offered.
        await expect(dialog.locator('.gift-house-location')).toHaveCount(1);
        const html = await createApp(page);
        const m = /window\.STROM_EMBEDDED_DATA = (\{[\s\S]*?\});<\/script>/.exec(html);
        const envelope = JSON.parse(m![1]) as { giftResearch?: { houses?: Record<string, { location?: unknown; timeline: unknown[]; holders: unknown[]; materials: unknown[] }> } };
        const house = envelope.giftResearch?.houses?.[KEY];
        expect(house?.location).toMatchObject({ lat: 49.51, lon: 15.21 });
        expect(house?.timeline).toHaveLength(1);
        expect(house?.holders).toHaveLength(1);
        expect(house?.materials).toEqual([]);
        expect(html.includes(MATERIAL)).toBe(false);

        const gift = await openFile(browser, html);
        // The map places the house by the research's location; the house page shows its timeline and holder.
        const located = await gift.evaluate((key) => {
            const ui = window.Strom.UI as unknown as { treeHouseOf(id: string): unknown; mapHouseResearch(h: unknown): { location?: { lat: number } } | null };
            return ui.mapHouseResearch(ui.treeHouseOf(key))?.location?.lat ?? null;
        }, KEY);
        expect(located).toBe(49.51);
        await gift.evaluate((key) => (window.Strom.UI as unknown as { openHousePage(id: string): boolean }).openHousePage(key), KEY);
        const pageEl = gift.locator('#house-page-modal, .house-page-overlay').first();
        await expect(pageEl).toContainText(BUILT);
        await expect(pageEl).toContainText(HOLDER);
        await expect(pageEl).not.toContainText(MATERIAL);

        // The history during a life the file carries: read for a person, never for one the package protects.
        const history = await gift.evaluate(() => {
            const env = window.Strom.DataManager.getEmbeddedEnvelope()!;
            const persons = Object.values(window.Strom.DataManager.getData().persons);
            const josef = persons.find(p => p.firstName === 'Josef')!.id;
            const jan = persons.find(p => p.firstName === 'Jan')!.id;
            env.giftResearch = { ...env.giftResearch, history: { state: { on: true, search: 'running' } as never, events: [], places: {}, hidden: [], cachedAt: '2026-12-01' }, historyShielded: [jan] };
            const ui = window.Strom.UI as unknown as { personPageHistory(id: string): unknown };
            return { josef: !!ui.personPageHistory(josef), jan: !!ui.personPageHistory(jan) };
        });
        expect(history).toEqual({ josef: true, jan: false });
        await gift.context().close();
    });

    test('the research not running: one sentence says the houses\' locations and results stay out', async ({ page }) => {
        const b = await setup(page);
        b.down = true;
        await poll(page);
        const dialog = await guideAtParts(page);
        await expect(dialog.locator('.gift-research-off'))
            .toHaveText('The research is not running: the houses\u2019 locations and research results will not be included.');
    });
});
