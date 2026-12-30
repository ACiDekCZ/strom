import { test, expect } from '@playwright/test';
import { scene, gw, startScene, stopScene, paired, bodyOf, noSideways, at } from './device-decide.js';

/**
 * The books of the research's tasks on a paired device (spec 157 K3.2): the gateway leaves out their settings, which
 * are the computer's, and the books and a file of one set aside are in Awaiting action all the same; the file is
 * answered from here (`books.aside`) and nothing leads to the settings. Invented data only.
 */

const FILE = '3.jpg.other-than-M0001';
const ROW = `.research-overview__waiting-item[data-id="aside:B0002/${FILE}"]`;
let aside: Record<string, unknown>[];

test.beforeEach(async () => {
    await startScene();
    scene.waiting = [];
    aside = [{ file: FILE, name: '3.jpg', recordset: 'B0002', image: 3, kind: 'other', media: 'M0001', at: at(-5) }];
    const inner = gw.onTunnel;
    gw.onTunnel = async (req, device) => {
        if (req.p === 'books/aside') {
            scene.writes.push(req);
            aside = [];
            return { s: 200, body: { done: bodyOf(req).do, aside } };
        }
        const reply = await inner(req, device);
        if (req.p !== 'status' || !reply) return reply;
        const s = reply.body as Record<string, unknown>;
        return { ...reply, body: {
            ...s, features: [...s.features as string[], 'books', 'inbox.aside'],
            books: { list: [{
                id: 'B0002', title: 'Matrika narozených Mlýnky 1895–1910', folder: 'B0002 Matrika narozených Mlýnky 1895–1910',
                access: 'online-free', url: 'https://archive.example/matrika/2', tasks: 2, waiting: 1, open: 1, parked: 0,
                need: '4–5', needCount: 2, onDisk: 1, download: 'range', get: 'images',
            }], more: 0, aside },
        } };
    };
});
test.afterEach(stopScene);
test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });

for (const v of [{ name: '390 dark', width: 390, dark: true }, { name: '1024', width: 1024 }] as const) {
    test(`German at ${v.name}: a file of a book set aside is offered and answered, no way to the books' settings (157 K3.2)`, async ({ page }) => {
        scene.actions = [...scene.actions, 'books.aside'];
        await paired(page, { ...v, lang: 'de' });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const row = page.locator(ROW);
        if (!await row.isVisible()) await page.locator('#research-overview button[aria-controls="ov-sec-waiting"][aria-expanded="false"]').click();
        await expect(row).toContainText('3.jpg');
        await row.locator('button').first().click();
        await expect(row.locator('[data-action="aside-discard"]')).toBeVisible();
        await noSideways(page);
        await expect(page.locator('#research-overview .research-overview__urgent-settings, #research-overview .research-overview__book-whole-settings')).toHaveCount(0);
        await row.locator('[data-action="aside-take"]').click();
        await expect.poll(() => scene.writes.filter(w => w.p === 'books/aside').map(w => bodyOf(w))).toEqual([{ file: FILE, do: 'take' }]);
        await expect(row).toHaveCount(0);
    });
}
