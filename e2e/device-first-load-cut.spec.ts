import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { leaveListOnly, noteFirstList } from './cut-first-load.js';
import { fakeFinds, fakeGlance, startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * The first load of a research's tree cut in the middle (package 0102): a phone out of memory takes the page away.
 * Back on the page, the load is made again by itself, nothing asked: cut while the file comes, and cut between the
 * tree's entry in the list and the tree itself (the list named a tree with nothing in it, "The saved tree is
 * missing"). After three pages that ended in it, it waits for the person. A tree held here is never asked for
 * again by itself, and nothing goes to the research. Invented data only (the Pýchavkovi of Mlýnky, the computer
 * Pracovna).
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';

function ged(): string {
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
        '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '1 REFN P0001', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Josef /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1880', '1 REFN P0003', '1 FAMC @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
        '0 TRLR',
    ].join('\n');
}

interface Asked {
    /** Every `tree.ged` asked. */
    trees: number;
    /** Everything written to the research. */
    writes: string[];
}

/** One tree of a research that gives the Research screen's data. `hold`: every `tree.ged` waits for it while it is set. */
function research(o: { hold: Promise<void> | null }): Asked {
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = fakeGlance({ id: PYCH, name: NAME });
    gw.finds = (_tree: string, q: Record<string, string>) => fakeFinds(q.since);
    const asked: Asked = { trees: 0, writes: [] };
    gw.onTunnel = async (req): Promise<TunnelReply | undefined> => {
        if (req.m === 'POST' && /^(sync|inbox|send|import|preview)/.test(req.p)) asked.writes.push(req.p);
        if (req.p !== 'tree.ged') return undefined;
        asked.trees++;
        if (o.hold) await o.hold;
        return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
    };
    return asked;
}

async function phone(context: BrowserContext): Promise<Page> {
    const page = await context.newPage();
    await page.setViewportSize({ width: 390, height: 844 });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        localStorage.setItem('strom-tour-offered', '1');
        localStorage.setItem('strom-device-home-line', 'hidden');
    });
    return page;
}

const screen = (page: Page) => page.locator('#phone-research');
const loadToast = (page: Page) => page.locator('.toast[data-kind="tree-load"]');
const josef = (page: Page) => page.locator('#tree-container .person-card', { hasText: 'Josef' }).first();

/** The trees of this research in the list, and the people of the tree open. */
const state = (page: Page) => page.evaluate((id) => {
    const s = (window as unknown as { Strom: { TreeManager: { getTrees(): { id: string; research?: { id: string }; personCount: number }[] }; DataManager: { getData(): { persons: object } } } }).Strom;
    return { trees: s.TreeManager.getTrees().filter(t => t.research?.id === id).map(t => t.personCount), people: Object.keys(s.DataManager.getData().persons).length };
}, PYCH);

let gw: FakeGateway;
test.beforeEach(async () => { gw = await startDeviceGateway(); });
test.afterEach(async () => { await gw.close(); });
test.use({ locale: 'en-US' });

test('the page ends while the tree downloads: back on it, the tree comes by itself', async ({ context }) => {
    let release = (): void => undefined;
    const o: { hold: Promise<void> | null } = { hold: new Promise(r => { release = r; }) };
    const asked = research(o);
    const first = await phone(context);
    await first.goto(gw.pairCode().url);
    await expect(screen(first)).toBeVisible({ timeout: 20000 });
    await first.locator('#bb-view-family').click();
    await expect(loadToast(first)).toBeVisible();
    await expect.poll(() => asked.trees).toBe(1);
    await first.close();
    o.hold = null;
    release();

    const back = await phone(context);
    await back.goto(`${gw.origin}/`);
    await expect(josef(back)).toBeVisible({ timeout: 20000 });
    expect(await state(back)).toEqual({ trees: [3], people: 3 });
    await expect.poll(() => back.evaluate(() => localStorage.getItem('strom-first-load'))).toBeNull();
    const n = asked.trees;
    await back.close();

    // Held here now: the next start shows the Research screen and asks for no tree.
    const later = await phone(context);
    await later.goto(`${gw.origin}/`);
    await expect(screen(later)).toBeVisible({ timeout: 20000 });
    await later.locator('#bb-view-family').click();
    await expect(josef(later)).toBeVisible({ timeout: 15000 });
    expect(asked.trees).toBe(n);
    expect(asked.writes).toEqual([]);
});

test('the page ends between the list and the tree: the tree comes by itself into its place, the saved tree never said missing', async ({ context }) => {
    const asked = research({ hold: null });
    const first = await phone(context);
    await noteFirstList(first);
    await first.goto(gw.pairCode().url);
    await expect(screen(first)).toBeVisible({ timeout: 20000 });
    await first.locator('#bb-view-family').click();
    await expect(josef(first)).toBeVisible({ timeout: 15000 });
    await expect.poll(() => first.evaluate(() => localStorage.getItem('strom-first-load'))).toBeNull();
    await first.close();

    await leaveListOnly(context, gw.origin, PYCH);
    const n = asked.trees;

    const back = await phone(context);
    await back.goto(`${gw.origin}/`);
    await expect(josef(back)).toBeVisible({ timeout: 20000 });
    expect(asked.trees).toBe(n + 1);
    // In its place: one tree of the research, no second one and no copy.
    expect(await state(back)).toEqual({ trees: [3], people: 3 });
    await expect(back.locator('#locked-data-notice')).toHaveCount(0);
    await expect(back.locator('.modal-overlay.active [role="dialog"]')).toHaveCount(0);
    expect(asked.writes).toEqual([]);
});

test('three pages in a row ended in the load: the next one waits for the person', async ({ context }) => {
    let release = (): void => undefined;
    const o: { hold: Promise<void> | null } = { hold: new Promise(r => { release = r; }) };
    const asked = research(o);
    const first = await phone(context);
    await first.goto(gw.pairCode().url);
    await expect(screen(first)).toBeVisible({ timeout: 20000 });
    await first.locator('#bb-view-family').click();
    await expect.poll(() => asked.trees).toBe(1);
    await first.close();
    for (const n of [2, 3]) {
        const again = await phone(context);
        await again.goto(`${gw.origin}/`);
        await expect.poll(() => asked.trees, { timeout: 20000 }).toBe(n);
        await expect(loadToast(again)).toBeVisible();
        await again.close();
    }
    o.hold = null;
    release();
    const last = await phone(context);
    await last.goto(`${gw.origin}/`);
    await expect(screen(last)).toBeVisible({ timeout: 20000 });
    await last.waitForTimeout(1500);
    expect(asked.trees).toBe(3);
    await expect(loadToast(last)).toHaveCount(0);
    await last.locator('#bb-view-family').click();
    await expect(josef(last)).toBeVisible({ timeout: 15000 });
    expect(await state(last)).toEqual({ trees: [3], people: 3 });
});
