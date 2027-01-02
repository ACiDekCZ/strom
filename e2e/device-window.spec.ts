import { test, expect, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { fakeFinds, fakeGlance, startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * Another window on a paired device (package 0102): a second tab at the
 * device's address, "Open as another window". It opens on the Table with the
 * tree's people, every view of its switcher shows them, and so do Places and
 * a person's page; nothing is thrown on the way. The main window leaves the
 * research's id out of what the window gets (on a device it is part of the
 * bridge's address), and the window has to do without it. Invented data only
 * (the Pýchavkovi of Mlýnky, the computer Pracovna).
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';

const ged = (): string => [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
    '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
    '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '2 PLAC Mlýnky', '1 REFN P0001', '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '2 PLAC Mlýnky', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @P0003@ INDI', '1 NAME Josef /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1880', '2 PLAC Mlýnky', '1 REFN P0003', '1 FAMC @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
    '0 TRLR',
].join('\n');

/** What the page throws or writes to the console as an error (a blocked outside address is not one of the app's). */
function troubles(page: Page): string[] {
    const list: string[] = [];
    page.on('pageerror', e => list.push(String(e)));
    page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) list.push(m.text()); });
    return list;
}

async function seeds(page: Page): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        localStorage.setItem('strom-tour-offered', '1');
        localStorage.setItem('strom-device-home-line', 'hidden');
    });
}

let gw: FakeGateway;
test.beforeEach(async () => {
    gw = await startDeviceGateway();
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = fakeGlance({ id: PYCH, name: NAME });
    gw.finds = (_tree: string, q: Record<string, string>) => fakeFinds(q.since);
    gw.onTunnel = async (req): Promise<TunnelReply | undefined> => req.p === 'tree.ged'
        ? { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() } : undefined;
});
test.afterEach(async () => { await gw.close(); });
test.use({ locale: 'en-US' });

for (const [width, height] of [[390, 844], [1300, 850]] as const) {
    test(`another window of a paired device shows the tree in every view (${width})`, async ({ page, context }) => {
        test.setTimeout(60_000);
        await page.setViewportSize({ width, height });
        await seeds(page);
        await page.goto(gw.pairCode().url);
        if (width < 641) {
            await expect(page.locator('#phone-research')).toBeVisible({ timeout: 20000 });
            await page.locator('#bb-view-family').click();
        }
        await expect(page.locator('#tree-canvas > .person-card', { hasText: 'Josef' })).toBeVisible({ timeout: 20000 });

        const win = await context.newPage();
        await win.setViewportSize({ width, height });
        await seeds(win);
        const wrong = troubles(win);
        await win.goto(`${gw.origin}/`);
        await win.locator('#second-tab-open').click();
        const rows = win.locator('#table-container .tv-body .tv-row', { hasText: 'Josef' });
        await expect(rows.first()).toBeVisible();

        const shown: Record<string, () => Promise<void>> = {
            family: () => expect(win.locator('#tree-canvas > .person-card')).toHaveCount(3),
            descendants: () => expect(win.locator('#tree-canvas > .person-card', { hasText: 'Josef' })).toBeVisible(),
            // Each bar says its person whole; the words in it are fitted to its width ("J. Pýchavka" in a wider font).
            timeline: async () => {
                const bars = win.locator('#timeline-container .timeline-bar');
                await expect(bars).toHaveCount(3);
                for (const [name, surname] of [['Jan Pýchavka, 1851–?', 'Pýchavka'], ['Marie Bedlová, 1855–?', 'Bedlová'], ['Josef Pýchavka, 1880–?', 'Pýchavka']]) {
                    const bar = win.locator(`#timeline-container .timeline-bar[aria-label^="${name}"]`);
                    await expect(bar).toBeVisible();
                    await expect(bar).toContainText(surname);
                }
            },
            fan: () => expect(win.locator('#fan-svg-main')).toContainText('Jan Pýchavka'),
            map: () => expect(win.locator('#map-container')).toBeVisible(),
            table: () => expect(rows.first()).toBeVisible(),
        };
        for (const [view, there] of Object.entries(shown)) {
            await test.step(view, async () => {
                if (width < 960) {
                    await win.locator('.sat-view-btn').click();
                    await win.locator(`.sat-view-menu [data-view="${view}"]`).click();
                } else await win.locator(`.sat-view-segment [data-view="${view}"]`).click();
                await expect.poll(() => win.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe(view);
                await there();
                expect(wrong).toEqual([]);
            });
        }
        await test.step("a person's page", async () => {
            await win.evaluate(() => {
                const { DataManager, UI } = window.Strom;
                UI.showPersonPage(DataManager.getAllPersons().find(p => p.firstName === 'Josef')!.id);
            });
            await expect(win.locator('#person-page-modal .pp-sub')).toContainText('Josef');
            await win.keyboard.press('Escape');
            await expect(win.locator('#person-page-modal')).toBeHidden();
        });
        await test.step('Places', async () => {
            await win.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
            await expect(win.locator('#places-modal')).toContainText('Mlýnky');
        });
        expect(wrong).toEqual([]);
    });
}
