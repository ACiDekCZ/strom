import { test, expect, type Page } from '@playwright/test';
import { fakeGlance, type TunnelReply } from './device-gateway.js';
import { scene, gw, writes, startScene, stopScene, T } from './device-decide.js';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';

/**
 * The questions of a whole send on a phone's Research screen (spec 157 K3.2): what was deleted here earlier (W-D) and
 * who is missing (W-N) have "Decide…" once the gateway announces them, which opens the Research overview at that very
 * question with its list, also in a page just loaded, where what waits comes only after the overview is drawn;
 * otherwise the row says where it is decided. Invented people only.
 */

const TREE_NAME = 'Pýchavkovi z Mlýnků';
const AT = '2026-11-20T08:00:00.000Z';
const APP = { key: 'app', name: 'Strom', kind: 'other' };
const KEYS = ['d0000000001', 'd0000000002'];
const DELETED = { id: 'W-D', order: 0, kind: 'deleted', section: 'decide', phase: 'todo', actions: ['answer'], at: AT, on: '', count: 2, group: APP, what: '2 facts deleted in the app earlier' };
const MISSING = { id: 'W-N-I0123', order: 1, kind: 'missing', section: 'decide', phase: 'todo', actions: ['answer'], at: AT, on: '', input: 'I0123', day: '2026-11-20', count: 3, of: 12,
    samples: [{ id: 'P0004', name: 'Hlívák Pýchavka' }], group: APP, what: '3 of 12 people are not in the file' };

test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });
test.beforeEach(async () => {
    await startScene();
    scene.waiting = [DELETED, MISSING];
    gw.waiting = scene.waiting;
    gw.glance = () => fakeGlance({ id: gw.trees[0].id, name: TREE_NAME }, {});
    const inner = gw.onTunnel;
    gw.onTunnel = async (req, device): Promise<TunnelReply | undefined> => {
        const path = req.p.split('?')[0];
        if (path === 'status') {
            const r = await inner(req, device);
            const body = r?.body as { features: string[] };
            return { ...r!, body: { ...body, features: [...body.features, 'glance', 'waiting.deleted', 'waiting.missing'] } };
        }
        if (req.m === 'GET' && path.startsWith('waiting/W-D')) return { s: 200, body: { count: 2, items: KEYS.map((key, i) => ({ key, what: 'fact', person: 'P0004', name: 'Hlívák Pýchavka', text: `Occupation ${i + 1}`, sentAt: AT })) } };
        if (req.m === 'GET' && path.startsWith('waiting/W-N-I0123')) {
            return { s: 200, body: { input: 'I0123', day: '2026-11-20', count: 3, of: 12, items: ['P0004', 'P0005', 'P0006'].map(id => ({ id, name: `Pýchavka ${id}` })) } };
        }
        return inner(req, device);
    };
});
test.afterEach(stopScene);

const row = (page: Page, id: string) => page.locator(`#phone-research .phone-wait[data-id="${id}"]`);
const decide = (page: Page, id: string) => row(page, id).getByRole('button', { name: 'Decide…' });
const item = (page: Page, id: string) => page.locator(`#research-overview .research-overview__waiting-item[data-id="${id}"]`);

/** Paired from the QR code: the phone's Research screen, its tree not read yet. */
async function screenOf(page: Page): Promise<void> {
    await page.clock.setFixedTime(T);
    await page.setViewportSize({ width: 390, height: 844 });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 15000 });
    await expect(row(page, 'W-D')).toBeVisible({ timeout: 15000 });
}

test('"Decide…" opens the overview at the question itself with its list, also in a page just loaded', async ({ page }) => {
    scene.actions = [...scene.actions, 'waiting.deleted', 'waiting.missing'];
    await screenOf(page);
    // The tree is here from before: the page loaded again draws the overview before the research's answer.
    await decide(page, 'W-D').tap();
    await expect(item(page, 'W-D').locator('[data-focus-key^="deleted:"]')).toHaveCount(2);
    await page.reload();
    await expect(row(page, 'W-D')).toBeVisible({ timeout: 15000 });
    await expect(row(page, 'W-D').locator('.phone-wait__note')).toBeHidden();
    await decide(page, 'W-N-I0123').tap();
    await expect(item(page, 'W-N-I0123').locator('.research-overview__missing-item')).toHaveCount(3);
    await expect(item(page, 'W-N-I0123').locator('[data-do="keep"]')).toBeEnabled();
    // It stays open once the research's answer has come; nothing was written by looking.
    await page.waitForTimeout(600);
    await expect(item(page, 'W-N-I0123')).toHaveClass(/is-open/);
    await expect(item(page, 'W-D')).not.toHaveClass(/is-open/);
    expect(writes()).toEqual([]);
});

test('not announced: the row says where it is decided, no button', async ({ page }) => {
    await screenOf(page);
    for (const id of ['W-D', 'W-N-I0123']) {
        await expect(row(page, id)).toContainText('It is decided on');
        await expect(decide(page, id)).toHaveCount(0);
    }
});
