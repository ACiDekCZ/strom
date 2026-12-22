import { test, expect, Page } from '@playwright/test';
import { HEAD, fakeBridge, openResearch, poll, researchGed, FakeBridge } from './research-bridge.js';

/**
 * A file or a house's name added or changed with nothing else changed goes to
 * the research, and "What will be sent" names it (1222). An unchanged tree
 * has nothing to send. German, a long name, light and dark, at 1440, 1024
 * and 390: nothing overflows. Invented data.
 */

const PICTURE = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/wAARCAHgAoADASIAAhEBAxEB/9k=';
const TITLE = 'Hochzeitsgesellschaft vor der Mühle in Oberhinterwald';
const HOUSE = 'Beim Großen Zwirnelgut am Quellteich';

async function linked(page: Page): Promise<FakeBridge> {
    await page.clock.setFixedTime(new Date('2026-11-17T10:30:00Z'));
    await openResearch(page, { ged: researchGed(HEAD, ['1 OBJE', '2 FORM jpeg', '2 TITL jan.jpg', `2 FILE ${PICTURE}`]) });
    const bridge = await fakeBridge(page, { features: ['media.app', 'material.links', 'sync.deleted'],
        accepts: { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null } });
    // The one write a research newly keeping the files gets by itself is behind (research-app-media.spec.ts).
    await poll(page);
    await page.evaluate(() => window.Strom.UI.researchSendNow());
    await expect.poll(() => bridge.posts.length).toBe(1);
    await poll(page);
    return bridge;
}

const due = (page: Page): Promise<number> => page.locator('#research-sync-send').count();

for (const width of [1440, 1024, 390]) {
    test.describe(`only a file and a house's name changed, at ${width}`, () => {
        test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

        test('nothing to send before; both named in what will be sent, and sent', async ({ page }) => {
            const bridge = await linked(page);
            if (width === 1440) expect(await due(page)).toBe(0);
            await page.evaluate(({ title, house }) => {
                const D = window.Strom.DataManager;
                const file = Object.values(D.getData().media ?? {})[0] as { id: string };
                D.setMediaTitle(file.id, title);
                D.setHouseUserData('oberhinterwald|12' as never, { name: house } as never, 'Hausname');
            }, { title: TITLE, house: HOUSE });
            await page.evaluate(() => { window.Strom.UI.setLanguage('de' as never); window.Strom.UI.dismissUndoToast(); });
            const panel = page.locator('#research-changes-panel');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(() => window.Strom.UI.showResearchChanges('send'));
                await expect(panel).toContainText('Titel des Anhangs');
                await expect(panel).toContainText(HOUSE);
                expect(await panel.evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('*')]
                    .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'visible').map(e => e.className))).toEqual([]);
                expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
                if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/nahled-soubor-dum-${width}-${scheme}.png` });
                await page.keyboard.press('Escape');
                await expect(panel).toHaveCount(0);
            }
            await page.evaluate(() => window.Strom.UI.researchSyncAction('send'));
            await expect.poll(() => bridge.posts.length).toBe(2);
            expect(bridge.posts[1]).toContain(TITLE.slice(0, 40));
            expect(bridge.posts[1]).toContain(HOUSE);
        });
    });
}
