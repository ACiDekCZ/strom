import { test, expect, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * Changes sent from a paired device whose answer takes long or is lost (spec 157, finding N4): the research is
 * asked what became of them, a failure is said only when they did not come there, nothing is written twice.
 * Invented data only (the Pýchavkovi of Mlýnky).
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';
const GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
    '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
    '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 REFN P0001', '1 FAMS @F0001@',
    '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 REFN P0002', '1 FAMS @F0001@',
    '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '0 TRLR',
].join('\n');

let gw: FakeGateway;
let sends: Record<string, unknown>[];
/** What the research does with a send: how long it takes to answer; `write` false: it never came there. */
let sync: { delay: number; write: boolean };

test.beforeEach(async () => {
    gw = await startDeviceGateway();
    sends = [];
    sync = { delay: 0, write: true };
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, {});
    gw.statusExtra = { accepts: { gedcom: true }, inbox: { trees: [], material: 0 }, head: '3c7a9e1f05b2', sends };
    gw.onTunnel = async (req): Promise<TunnelReply | undefined> => {
        if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: GED };
        if (req.p !== 'sync' || req.m !== 'POST') return undefined;
        const body = Buffer.from((req as { b64?: string }).b64 ?? '', 'base64url').toString('utf8');
        const intake = `R20261230${sends.length + 1}`;
        if (sync.write) {
            sends.unshift({ intake, at: new Date().toISOString(), state: 'pending', changes: 1, tree: /1 _STROM_APP_TREE (\S+)/.exec(body)?.[1], sent: /1 _STROM_SENT (\S+)/.exec(body)?.[1] });
        }
        if (sync.delay) await new Promise(r => setTimeout(r, sync.delay));
        if (sync.write) Object.assign(sends[0], { state: 'written', decidedAt: new Date().toISOString() });
        return { s: 200, body: { ok: true, changes: 1, inbox: false, head: '4d8b0f2a16c3', conflicts: [], intake } };
    };
});
test.afterEach(async () => { await gw.close(); });

const posts = () => gw.tunnelled.filter(r => r.p === 'sync' && r.m === 'POST');
const failed = (page: Page) => page.locator('.toast', { hasText: /couldn't be reached|didn't answer in time/ });
const sentState = (page: Page) => page.evaluate(() => {
    const tm = window.Strom.TreeManager;
    return tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.sent?.state;
});

async function edited(page: Page): Promise<void> {
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => { localStorage.setItem('strom-tour-offered', '1'); localStorage.setItem('strom-device-home-line', 'hidden'); });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(page.locator('#phone-research')).toBeVisible({ timeout: 15000 });
    await page.locator('#bb-view-family').click();
    // Loaded whole: its people are drawn before its tie to the research is written, and edits wait for that (nothing
    // could be sent before it).
    await page.waitForFunction(() => {
        const tm = window.Strom.TreeManager;
        return Object.keys(window.Strom.DataManager.getData().persons).length > 0
            && !!tm.getTreeMetadata(tm.getActiveTreeId()!)?.research?.fingerprint;
    });
    await expect(page.locator('.toast--progress')).toHaveCount(0, { timeout: 15000 });
    // What the research takes is known and it answers: a send goes straight to it.
    await expect.poll(() => page.evaluate(id => window.Strom.UI.researchSyncCapable(id) && window.Strom.UI.researchBridgeUp(id), PYCH), { timeout: 15000 }).toBe(true);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = Object.values(dm.getData().persons).find(p => p.firstName === 'Jan')!;
        dm.updatePerson(jan.id, { firstName: 'Jan Nepomuk' });
    });
}
/** The sentence of a failed send keeps the toast's width, its actions under it, all on the screen (a wide font too). */
async function sentenceKeepsWidth(page: Page): Promise<void> {
    await page.addStyleTag({ content: '.toast, .toast button { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
    const at = await failed(page).evaluate(t => {
        const r = (e: Element) => e.getBoundingClientRect();
        const body = r(t.querySelector('.toast-body')!);
        return { toast: r(t).width, top: r(t).top, body: body.width, bodyBottom: body.bottom, actionsTop: r(t.querySelector('.toast-actions')!).top };
    });
    expect(at.top).toBeGreaterThanOrEqual(0);
    expect(at.body).toBeGreaterThan(at.toast * 0.6);
    expect(at.actionsTop).toBeGreaterThanOrEqual(at.bodyBottom);
}
const send = (page: Page) => page.evaluate(() => { void window.Strom.UI.researchSendNow({ previewed: true }); });

test.describe('a long send from a device (en)', () => {
    // The waits inside (a send of 9.5 s, the research asked for up to 25 s) take most of the usual 30 s.
    test.describe.configure({ timeout: 60_000 });
    test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

    test('answered after more than 8 s: taken as written, no failure said', async ({ page }) => {
        sync.delay = 9500;
        await edited(page);
        await send(page);
        await expect.poll(() => sentState(page), { timeout: 25000 }).toBe('written');
        await expect(failed(page)).toHaveCount(0);
        expect(posts()).toHaveLength(1);
    });

    test('the answer cut while it is written: asked for, no failure said, sent once', async ({ page }) => {
        gw.dropWrites = ['sync'];
        await edited(page);
        await send(page);
        await expect.poll(() => sentState(page), { timeout: 25000 }).toBe('written');
        await expect(failed(page)).toHaveCount(0);
        expect(posts().length).toBe(1);
        expect(sends).toHaveLength(1);
    });

    test('the computer away right after it took the send: not known, said so; Try again finds it there, nothing goes twice', async ({ page }) => {
        const answer = gw.onTunnel;
        gw.onTunnel = async (req, device) => {
            const reply = await answer(req, device);
            if (req.p === 'sync' && req.m === 'POST') gw.unreachable = true;
            return reply;
        };
        gw.dropWrites = ['sync'];
        await edited(page);
        await send(page);
        await expect(page.locator('.toast', { hasText: "didn't answer in time" })).toBeVisible({ timeout: 30000 });
        await sentenceKeepsWidth(page);
        gw.unreachable = false;
        await failed(page).getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => sentState(page), { timeout: 15000 }).toBe('written');
        expect(posts().length).toBe(1);
    });

    test('it never came there: said, and Try again sends it', async ({ page }) => {
        sync.write = false;
        gw.dropWrites = ['sync'];
        await edited(page);
        await send(page);
        await expect(failed(page)).toBeVisible({ timeout: 25000 });
        sync.write = true;
        await failed(page).getByRole('button', { name: 'Try again' }).click();
        // What will be sent is shown first, as with any send by hand.
        await page.getByRole('button', { name: 'Send', exact: true }).click();
        await expect.poll(() => sentState(page), { timeout: 15000 }).toBe('written');
        expect(sends).toHaveLength(1);
    });
});
