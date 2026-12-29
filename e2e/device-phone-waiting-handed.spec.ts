import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, Page } from '@playwright/test';
import { fakeGlance, startDeviceGateway, FakeGateway } from './device-gateway';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';

/**
 * A task handed over to another person or computer (spec 201) on a phone's Research screen: the same as in the
 * overview (handed over, to whom, since when, the results back) and no action, though the glance offers "Back to
 * To do" of it; an answer being written when its task is handed over says so at once and keeps its text. Invented
 * people only.
 */

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pálenští ze Mlýnků';
const T = Date.parse('2026-12-26T12:00:00Z');
const TO = 'Maxmilián Vymyšlený-Pomněnkový';
const letter = (id: string, what: string) => ({
    id, what, on: 'the parish office', at: '2026-12-24T09:00:00Z', kind: 'letter', section: 'letter', phase: 'todo',
    group: { key: 'letters', name: 'Dopisy', kind: 'office' }, person: 'P0001', actions: ['answer', 'sent'],
});
const handed = (id: string, what: string) => ({
    ...letter(id, what), on: `handed to ${TO} 2026-12-24`, kind: 'handed', section: 'other', phase: 'sent', sentAt: '2026-12-24T09:00:00Z', sentDay: '2026-12-24',
    group: { key: 'handed', name: 'Předáno', kind: 'other' }, handed: { to: TO, since: '2026-12-24', results: 2 },
    // As the research's glance offers it (a sent item), though its bridge refuses it (409 task.handed).
    actions: ['unsent', 'answer'],
});

let gw: FakeGateway;
const row = (page: Page, id: string) => page.locator(`#phone-research .phone-wait[data-id="${id}"]`);

async function snap(page: Page, name: string): Promise<void> {
    const dir = process.env.HANDED_SNAPS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

test.beforeEach(async ({ page }) => {
    gw = await startDeviceGateway();
    gw.trees = [{ id: TREE, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.features = ['waiting.groups', 'waiting.sentDay'];
    gw.glance = () => fakeGlance({ id: TREE, name: NAME }, { people: { P0001: { name: 'Josef Pálenský', span: '1840–1901' } } });
    await page.clock.setFixedTime(T);
    gw.clockOffsetMs = T - Date.now();
    await page.setViewportSize({ width: 390, height: 844 });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
});
test.afterEach(async () => { await gw.close(); });

async function paired(page: Page): Promise<void> {
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(page.locator('#phone-research')).toBeVisible({ timeout: 15000 });
}

for (const [locale, scheme, tag, line] of [
    ['en-US', 'light', 'Handed over', `handed over to ${TO} · 12/24 · 2 results back`],
    ['de-DE', 'dark', 'Übergeben', `übergeben an ${TO} · 24.12. · 2 Ergebnisse zurück`],
] as const) {
    test.describe(`on a phone (${locale})`, () => {
        test.use({ locale, timezoneId: 'UTC', colorScheme: scheme });

        test('says to whom, since when and the results back; no action, nothing runs over', async ({ page }) => {
            gw.waiting = [handed('T0041', 'Projít matriku oddaných Dolní Mlýnky 1838–1861'), letter('T0043', 'Dopis farnímu úřadu')];
            await paired(page);
            const r = row(page, 'T0041');
            await expect(r.locator('.phone-wait__tag').first()).toHaveText(tag);
            await expect(r.locator('.phone-wait__meta-text')).toHaveText(`· ${line}`);
            await expect(r.locator('.phone-wait__acts button')).toHaveCount(0);
            await expect(row(page, 'T0043').locator('.phone-wait__acts button').first()).toBeVisible();
            expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
            await r.scrollIntoViewIfNeeded();
            await snap(page, `telefon-uvod-${locale}-${scheme}`);
        });
    });
}

/** The bridge's own samples of handing over (spec 201 A0). */
const SAMPLES = JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8')) as
    { status: { waiting: Record<string, unknown>[]; handover: Record<string, unknown> }; takeBack: unknown; snooze: unknown };

test.describe('a research that lets a device act on a task handed over (spec 201 A1)', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });

    test('the reminder, waiting on and back to the queue under one another, 44 px; no file is made here', async ({ page }) => {
        gw.features = ['waiting.groups', 'waiting.sentDay', 'task.handover', 'task.handover.device'];
        gw.waiting = structuredClone(SAMPLES.status.waiting);
        gw.handover = { ...structuredClone(SAMPLES.status.handover), jobs: [] };
        const sent: { p: string; b: unknown }[] = [];
        gw.onTunnel = r => {
            if (r.m !== 'POST' || !r.p.startsWith('device/handover/')) return undefined;
            sent.push({ p: r.p, b: r.b });
            return { s: 200, body: r.p.endsWith('snooze') ? SAMPLES.snooze : SAMPLES.takeBack };
        };
        await paired(page);
        const r = row(page, 'T0042');
        await expect(r).toContainText('36 Tage');
        const acts = r.locator('.phone-wait__acts button');
        await expect(acts).toHaveCount(5);
        for (const b of await acts.all()) {
            const box = (await b.boundingBox())!;
            expect(box.height).toBeGreaterThanOrEqual(44);
            expect(box.width).toBeGreaterThan(300);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
        await r.scrollIntoViewIfNeeded();
        await snap(page, 'telefon-pripomenuti-de');
        await r.locator('button[data-do="snooze"]').click();
        await expect.poll(() => sent.map(x => x.p)).toEqual(['device/handover/snooze']);
        await r.locator('button[data-do="take-back"]').click();
        await expect(page.locator('#handover-back-modal')).toBeVisible();
        await snap(page, 'telefon-vzit-zpet-de');
        await page.locator('#handover-take-back').click();
        await expect.poll(() => sent.map(x => x.p)).toEqual(['device/handover/snooze', 'device/handover/take-back']);
    });

    test('three tasks in one file: one row; one of them or all taken back', async ({ page }) => {
        gw.features = ['waiting.groups', 'waiting.sentDay', 'task.handover', 'task.handover.device', 'task.handover.many'];
        gw.waiting = ['T0051', 'T0052', 'T0053'].map((id, i) => {
            const w = handed(id, `Křest Josefa Vzorného ${i + 1}`);
            return { ...w, handed: { ...w.handed, results: 0, kind: 'person', handover: 'h-20261124-9f8e7d6c', remind: false, whatOut: `Křest ${i + 1}`, group: { tasks: 4, returned: 1 } } };
        });
        gw.handover = { ...structuredClone(SAMPLES.status.handover), jobs: [] };
        const sent: { p: string; b: unknown }[] = [];
        gw.onTunnel = r => {
            if (r.m !== 'POST' || !r.p.startsWith('device/handover/')) return undefined;
            sent.push({ p: r.p, b: r.b });
            return { s: 200, body: { tasks: [{ id: 'T0052', state: 'open' }], head: 'c1', undo: false } };
        };
        await paired(page);
        const rows = page.locator('#phone-research .phone-wait').filter({ hasText: TO });
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText('4 Aufgaben');
        await expect(rows.locator('.phone-wait__code')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
        await rows.scrollIntoViewIfNeeded();
        await snap(page, 'telefon-soubor-de');
        await rows.locator('button[data-do="take-back"]').click();
        const back = page.locator('#handover-back-modal');
        await expect(back.getByRole('radio')).toHaveCount(4);
        await expect(page.locator('#handover-back-all')).toBeChecked();
        await page.locator('#handover-back-one-T0052').check();
        await snap(page, 'telefon-soubor-vzit-zpet-de');
        await page.locator('#handover-take-back').click();
        await expect.poll(() => sent.length).toBe(1);
        expect(sent[0].p).toBe('device/handover/take-back');
        expect(JSON.parse(String(sent[0].b))).toMatchObject({ handover: 'h-20261124-9f8e7d6c', tasks: ['T0052'] });
    });
});

test.describe('an answer being written (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC' });

    test('its task handed over meanwhile: said in the open form at once, the text stays; taken back, it can be sent', async ({ page }) => {
        gw.waiting = [letter('T0043', 'Dopis farnímu úřadu')];
        await paired(page);
        await row(page, 'T0043').locator('button[data-do="answer"]').click();
        const form = page.locator('#phone-waiting-answer');
        await form.locator('textarea').fill('The office has written back.');
        const why = form.locator('.waiting-answer__error');
        await expect.poll(() => gw.streams()).toBeGreaterThan(0);

        gw.waiting = [handed('T0043', 'Dopis farnímu úřadu')];
        gw.sendEvent({ event: 'change', data: { head: 'b1' } });
        await expect(why).toContainText(`handed over to ${TO}`);
        await expect(form.locator('textarea')).toHaveValue('The office has written back.');

        gw.waiting = [letter('T0043', 'Dopis farnímu úřadu')];
        gw.sendEvent({ event: 'change', data: { head: 'b2' } });
        await expect(why).toBeHidden();
        await expect(form.locator('textarea')).toHaveValue('The office has written back.');
        await expect(form.locator('.phone-answer__send')).toHaveAttribute('aria-disabled', 'false');
    });
});

test.describe('why a person does a task (spec 211)', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });

    test('its quiet line in the row, nothing runs over; an older research says none', async ({ page }) => {
        gw.waiting = [{ ...letter('T0043', 'Dopis farnímu úřadu'), byHand: { why: 'human-check' } }, letter('T0044', 'Dopis obecnímu úřadu')];
        await paired(page);
        await expect(row(page, 'T0043').locator('.phone-wait__note')).toHaveText(/^Von Hand: /);
        await expect(row(page, 'T0044').locator('.phone-wait__note')).toBeHidden();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    });
});
