import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, Page } from '@playwright/test';
import { fakeGlance, startDeviceGateway, FakeGateway, TunnelReply } from './device-gateway';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';

/**
 * A conflict of an edit made in the app decided from its row on a phone's
 * Research screen (B091): both values said, "Keep from the app" / "Take from
 * the research" through the gateway (device/conflict/<X>), both ways for
 * parents, a wedding and an event; clicked twice asked once; the gateway's
 * refusals said at the row; decided elsewhere: said, the row goes. Invented
 * people only.
 */

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pálenští ze Mlýnků';
const T = Date.parse('2026-12-17T16:00:00Z');
const at = '2026-12-17T14:05:00Z';
const PEOPLE = { P0001: { name: 'Josef Pálenský', span: '1840–1901' }, P0003: { name: 'Maxmilián Vymyšlený-Pomněnkový', span: '1870–1932' } };
const item = (id: string, what: string, fact: string, user: string, research: string, person = 'P0003', extra: Record<string, unknown> = {}) => ({
    id, what, on: 'user', at, kind: 'conflict', section: 'decide', phase: 'todo', group: { key: 'conflicts', name: 'Konflikty', kind: 'other' },
    person, take: true, fact, values: { user, research }, actions: [], ...extra,
});
const items = () => [
    item('X0021', 'Rodiče: Maxmilián Vymyšlený-Pomněnkový', 'FAMC', 'Josef Pálenský & Kunhuta Smyšlená-Kopretinová', 'Bartoloměj Vymyšlený-Pomněnkový & Apolena Fiktivní-Chrpová'),
    item('X0009', 'Sňatek: Josef Pálenský', 'value', '1866', '1867', 'P0001'),
    item('X0014', 'Povolání: Maxmilián Vymyšlený-Pomněnkový', 'value', 'tkadlec', 'mlynář'),
];

let gw: FakeGateway;
let posts: { p: string; b: unknown }[];
let replies: TunnelReply[];

function research(waiting: Record<string, unknown>[] = items()): void {
    posts = [];
    replies = [];
    gw.trees = [{ id: TREE, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.features = ['waiting.groups'];
    gw.actions = ['conflict.decide'];
    gw.waiting = waiting;
    gw.glance = () => fakeGlance({ id: TREE, name: NAME }, { people: PEOPLE });
    gw.onTunnel = (req): TunnelReply | undefined => {
        const m = /^device\/conflict\/([^/]+)$/.exec(req.p);
        if (!m || req.m !== 'POST') return undefined;
        posts.push({ p: req.p, b: typeof req.b === 'string' ? JSON.parse(req.b) : req.b });
        const reply = replies.shift();
        if (reply) return reply;
        gw.waiting = gw.waiting!.filter(w => w.id !== m[1]);
        return { s: 200, body: { decided: m[1], take: (posts.at(-1)!.b as { take: string }).take, head: 'a1b2c3d4e5f6' } };
    };
}

const screen = (page: Page) => page.locator('#phone-research');
const row = (page: Page, id: string) => screen(page).locator(`.phone-wait[data-id="${id}"]`);
const btn = (page: Page, id: string, take: 'user' | 'research') => row(page, id).locator(`button[data-do="conflict-${take}"]`);
const toast = (page: Page) => page.locator('.toast').last();

async function paired(page: Page): Promise<void> {
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
            const w = window as unknown as { __schemes: string[] };
            w.__schemes = [];
            document.addEventListener('click', e => {
                const a = (e.target as Element | null)?.closest?.('a[href^="strom-research:"]');
                if (a) w.__schemes.push(a.getAttribute('href')!);
            }, true);
        } catch { /* none */ }
    });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(screen(page)).toBeVisible({ timeout: 15000 });
}

test.beforeEach(async ({ page }) => {
    gw = await startDeviceGateway();
    await page.clock.setFixedTime(T);
    gw.clockOffsetMs = T - Date.now();
    await page.setViewportSize({ width: 390, height: 844 });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
});
test.afterEach(async () => { await gw.close(); });

test.describe('a conflict decided in its row on a phone (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    for (const take of ['user', 'research'] as const) {
        test(`parents, a wedding and an event: ${take}; the rows go, the toast says the value; no link into the research`, async ({ page }) => {
            research();
            await paired(page);
            for (const w of items()) {
                await expect(row(page, w.id)).toContainText(w.values.user);
                await expect(row(page, w.id)).toContainText(w.values.research);
                await expect(btn(page, w.id, 'user')).toHaveText('Keep from the app');
                await expect(btn(page, w.id, 'research')).toHaveText('Take from the research');
                await btn(page, w.id, take).click();
                await expect(toast(page)).toHaveText(`Conflict decided: ${w.values[take]}`);
                await expect(row(page, w.id)).toHaveCount(0);
            }
            expect(posts).toEqual(items().map(w => ({ p: `device/conflict/${w.id}`, b: { take } })));
            expect(await page.evaluate(() => (window as unknown as { __schemes: string[] }).__schemes)).toEqual([]);
        });
    }

    test('clicked twice asked once; busy and refused said at the row, the choice stays; decided elsewhere: said, the row goes', async ({ page }) => {
        research();
        await paired(page);
        await btn(page, 'X0014', 'user').dblclick();
        await expect(row(page, 'X0014')).toHaveCount(0);
        expect(posts).toHaveLength(1);
        replies.push({ s: 503, body: { code: 'busy', error: 'Busy.' } });
        await btn(page, 'X0009', 'research').click();
        await expect(row(page, 'X0009').locator('.phone-wait__problem')).toHaveText('The research is writing a send right now; the decision did not go through.');
        await expect(btn(page, 'X0009', 'research')).toBeEnabled();
        replies.push({ s: 409, body: { code: 'conflict.decided', error: 'Decided.', decided: { by: 'terminal', at, take: 'user' } } });
        await btn(page, 'X0009', 'research').click();
        await expect(toast(page)).toHaveText('Already decided in the research: 1866');
        await expect(row(page, 'X0009')).toHaveCount(0);
        // The gateway keeps it for the computer: the sentence, the choices go.
        replies.push({ s: 403, body: { code: 'device.computer-only', error: 'Computer only.' } });
        await btn(page, 'X0021', 'user').click();
        await expect(btn(page, 'X0021', 'user')).toHaveCount(0);
        await expect(row(page, 'X0021')).toContainText('Pracovna');
    });

    test('a person deleted in the research: the deletion asks first', async ({ page }) => {
        research([item('X0013', 'Josef Pálenský', 'PERSON', 'kept', 'deleted', 'P0001', { sides: { user: 'keep', research: 'remove' } })]);
        await paired(page);
        await btn(page, 'X0013', 'research').click();
        const dialog = page.locator('#confirmation-modal');
        await dialog.locator('#confirm-cancel-btn').click();
        expect(posts).toEqual([]);
        await btn(page, 'X0013', 'research').click();
        await dialog.locator('#confirm-ok-btn').click();
        await expect(row(page, 'X0013')).toHaveCount(0);
        expect(posts).toEqual([{ p: 'device/conflict/X0013', b: { take: 'research', confirm: 'remove' } }]);
    });
});

for (const locale of ['de-DE', 'cs-CZ'] as const) {
    test.describe(`the phone's row, ${locale}`, () => {
        test.use({ locale, timezoneId: 'UTC' });
        for (const dark of [false, true]) {
            test(`the whole buttons at 390${dark ? ' (dark)' : ''}, nothing sideways`, async ({ page }) => {
                if (dark) await page.emulateMedia({ colorScheme: 'dark' });
                research();
                await paired(page);
                await btn(page, 'X0021', 'user').scrollIntoViewIfNeeded();
                for (const take of ['user', 'research'] as const) {
                    const box = (await btn(page, 'X0021', take).boundingBox())!;
                    expect(box.height).toBeGreaterThanOrEqual(43.5);
                    expect(box.x + box.width).toBeLessThanOrEqual(390);
                    expect(await btn(page, 'X0021', take).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
                const dir = process.env.STROM_SHOTS_DIR;
                if (dir) {
                    mkdirSync(dir, { recursive: true });
                    await page.screenshot({ path: join(dir, `phone-${locale.slice(0, 2)}-390${dark ? '-dark' : ''}.png`) });
                }
            });
        }
    });
}
