import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, fakeGlance, fakeWaiting, type FakeGateway, type TunnelReply } from './device-gateway.js';

/**
 * Files from a paired device (spec 157 K3.1, K3.8) through the fake gateway: an answer with its files, a
 * person's original and pages to read, each only where the gateway announces its kind. The computer away, a
 * busy gateway, a full storage and a closed page lose nothing and write nothing twice; what waits is seen and can be sent or
 * discarded. Invented data only (the Pýchavkovi of Mlýnky). `STROM_SHOTS_DIR` set: screenshots go there.
 */

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';
const T = Date.parse('2026-11-25T11:00:00Z');
const at = (min: number): string => new Date(T - min * 60_000).toISOString();
const PNG = readFileSync('e2e/fixtures/avatar.png');
const photo = (name: string, n: number) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(`mlynky-${n}`)]) });
const READ_ID = 'D20261230110000-a1b2';
const ACCEPTS = {
    media: { max: 500 * 1024 * 1024, region: true },
    read: { ready: true, readers: 2, types: ['image/jpeg', 'image/png', 'application/pdf'], max: 20 * 1024 * 1024, pages: 10, langs: ['cs', 'en', 'de'] },
};
const FILES = ['ask', 'media.task', 'media.person', 'media.read'];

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

let gw: FakeGateway;
test.beforeEach(async () => { gw = await startDeviceGateway(); });
test.afterEach(async () => { await gw.close(); });

interface Req { p: string; m: string; h?: Record<string, string>; b?: unknown }
type Answer = (req: Req) => TunnelReply | undefined;

function research(actions: string[], answer: Answer = () => undefined, what?: string): void {
    const waiting = fakeWaiting(at);
    if (what) waiting.items[0].what = what;
    gw.trees = [{ id: PYCH, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.glance = () => fakeGlance({ id: PYCH, name: NAME }, { waiting });
    gw.agent = { start: true, bridge: true };
    gw.actions = actions;
    gw.features = ['waiting.answer', 'waiting.answer.edit', 'read.now'];
    gw.statusExtra = { accepts: ACCEPTS };
    gw.onTunnel = (req): TunnelReply | undefined => {
        if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
        return answer(req as Req);
    };
}

const saved: Answer = req => (req.p === 'waiting/T0007' && req.m === 'POST' ? { s: 200, body: { task: 'T0007', head: '4d8b0f2a16c3' } } : undefined);
const state = (page: Page): Promise<string | undefined> =>
    page.evaluate(() => (globalThis as unknown as { __stromDevice?: { connection(): { state: string } | null } }).__stromDevice?.connection()?.state);
const screen = (page: Page) => page.locator('#phone-research');
const row = (page: Page, id: string) => screen(page).locator(`.phone-sec[data-sec="waiting"] .phone-wait[data-id="${id}"]`);
const answerSheet = (page: Page) => page.locator('#phone-waiting-answer');
const list = (page: Page) => page.locator('.device-waiting');
const texts = () => gw.tunnelled.filter(r => r.p === 'waiting/T0007' && r.m === 'POST') as unknown as Req[];
const low = (h: Record<string, string> | undefined): Record<string, string> => Object.fromEntries(Object.entries(h ?? {}).map(([k, v]) => [k.toLowerCase(), v]));

/** `clock` false: the real one (a reload then reads the research's status again by its timers). */
async function paired(page: Page, clock = true): Promise<void> {
    if (clock) {
        await page.clock.setFixedTime(T);
        gw.clockOffsetMs = T - Date.now();
    }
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
    await expect(screen(page)).toBeVisible({ timeout: 15000 });
}

async function openTree(page: Page): Promise<void> {
    // After a reload the start goes over the bar first: a tap then is lost.
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(screen(page)).toBeVisible({ timeout: 15000 });
    await page.locator('#bb-view-family').click();
    await expect(screen(page)).toBeHidden({ timeout: 15000 });
    await page.waitForFunction(() => Object.keys(window.Strom.DataManager.getData().persons).length > 0);
}

/** The answer written with two photos, not sent yet. */
async function answerWritten(page: Page, label = 'Answer'): Promise<void> {
    await row(page, 'T0007').getByRole('button', { name: label, exact: true }).click();
    const sheet = answerSheet(page);
    await sheet.locator('textarea').fill('Found on fol. 12.');
    await sheet.locator('input[type="file"]').last().setInputFiles([photo('fol-12.png', 1), photo('fol-13.png', 2)]);
    await expect(sheet.getByText('fol-13.png')).toBeVisible();
}

const online = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('online')));

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

test.describe('an answer with files (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

    test('the files go sealed as what the text follows, each with its key, then the text; nothing waits', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(answerSheet(page)).toHaveCount(0);
        expect(gw.media).toHaveLength(2);
        const heads = gw.media.map(m => low(m.meta));
        expect(heads.map(h => [h['x-strom-task'], h['x-strom-answer-follows']])).toEqual([['T0007', '1'], ['T0007', '1']]);
        expect(texts()).toHaveLength(1);
        const keys = [...heads.map(h => h['x-strom-ask']), low(texts()[0].h)['x-strom-ask']];
        expect(new Set(keys).size).toBe(3);
        for (const k of keys) expect(k).toMatch(/^[\w-]{16,64}$/);
        // The research keeps the answer changeable: the task no longer waits.
        await expect(row(page, 'T0007')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    test('a busy gateway is waited for; the text goes once', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        gw.mediaSteps = ['busy', null];
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(answerSheet(page)).toHaveCount(0, { timeout: 15000 });
        expect(gw.media).toHaveLength(2);
        expect(texts()).toHaveLength(1);
    });

    test('the computer away while sending: it waits, is seen, and goes by itself once back; nothing twice', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        gw.unreachable = true;
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(page.locator('.toast', { hasText: 'The answer waits on this device' })).toBeVisible({ timeout: 30000 });
        await expect(answerSheet(page)).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        const kept = list(page).locator('[data-kept="answer"]');
        await expect(kept).toContainText('Answer: Register N Mlýnky 1849–1860, fol. 12');
        await expect(kept).toContainText('2 files · sent once the computer takes it');
        await page.evaluate(() => window.Strom.UI.closeDeviceWaiting());
        expect(texts()).toHaveLength(0);
        await online(page);
        await expect.poll(() => state(page)).toBe('unreachable');
        gw.unreachable = false;
        await online(page);
        await expect.poll(() => texts().length, { timeout: 20000 }).toBe(1);
        expect(gw.media).toHaveLength(2);
        await expect(page.locator('.toast', { hasText: 'Answer from this device saved' })).toBeVisible({ timeout: 15000 });
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    const CUT = { s: 422, body: { code: 'media.cut-short', params: { name: 'fol-13.png', kind: 'PNG' } } };

    test('a file the research never takes stops there with why; taken out in the form, the rest goes once (157 N1)', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        let asked = 0;
        gw.onMedia = m => (decodeURIComponent(low(m.meta)['x-strom-name'] ?? '').includes('fol-13') || gw.media.length === 1 ? (asked++, CUT) : undefined);
        const sheet = answerSheet(page);
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toContainText('fol-13.png: The PNG file', { timeout: 15000 });
        await expect(sheet.locator('textarea')).toHaveValue('Found on fol. 12.');
        await shot(page, 'n1-form-en-390');
        await online(page);
        expect(texts()).toHaveLength(0);
        await sheet.getByRole('button', { name: /fol-13\.png/ }).click();
        await expect(sheet.getByText('fol-13.png')).toHaveCount(0);
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toHaveCount(0, { timeout: 15000 });
        expect(asked).toBe(1);
        expect(gw.media).toHaveLength(1);
        expect(texts()).toHaveLength(1);
    });

    test('an answer that waited and whose file the research never takes: not sent over and over; the file replaced, all goes once (157 N1)', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        gw.unreachable = true;
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(page.locator('.toast', { hasText: 'The answer waits on this device' })).toBeVisible({ timeout: 30000 });
        let asked = 0;
        gw.onMedia = () => (gw.media.length === 1 && !asked ? (asked++, CUT) : undefined);
        await online(page);
        await expect.poll(() => state(page)).toBe('unreachable');
        gw.unreachable = false;
        await online(page);
        await expect.poll(() => asked, { timeout: 20000 }).toBe(1);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        const kept = list(page).locator('[data-kept="answer"]');
        await expect(kept).toContainText('fol-13.png: ');
        await shot(page, 'n1-waits-en-390');
        const before = gw.mediaRequests.length;
        await online(page);
        await page.waitForTimeout(1500);
        expect(gw.mediaRequests.length).toBe(before);
        const choice = page.waitForEvent('filechooser');
        await kept.locator('[data-act="answer-file-new"]').click();
        await (await choice).setFiles([photo('fol-13-whole.png', 3)]);
        await expect.poll(() => texts().length, { timeout: 15000 }).toBe(1);
        expect(gw.media).toHaveLength(2);
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    test('an image whose number is missing: said so, the draft stays (157 N2)', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await answerWritten(page);
        gw.onMedia = () => ({ s: 409, body: { code: 'waiting.image-unknown', missing: [31, 32] } });
        const sheet = answerSheet(page);
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toContainText('fol-12.png: The image number is missing', { timeout: 15000 });
        await expect(sheet).toContainText('31.jpg');
        await expect(sheet.locator('textarea')).toHaveValue('Found on fol. 12.');
        await expect(sheet.getByText('fol-13.png')).toBeVisible();
        expect(texts()).toHaveLength(0);
    });

    test('the page closed while the text is on its way: it goes after the next start under the same key', async ({ page }) => {
        let lost = true;
        research(FILES, req => {
            if (req.p !== 'waiting/T0007' || req.m !== 'POST') return undefined;
            return lost ? { s: 503, body: { code: 'locked' } } : { s: 200, body: { task: 'T0007', head: '4d8b0f2a16c3' } };
        });
        await paired(page);
        await answerWritten(page);
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect.poll(() => texts().length, { timeout: 15000 }).toBeGreaterThan(0);
        const url = page.url();
        await page.goto('about:blank');
        const before = texts().length;
        lost = false;
        await page.goto(url);
        await expect.poll(() => texts().length, { timeout: 20000 }).toBe(before + 1);
        expect(new Set(texts().map(r => low(r.h)['x-strom-ask'])).size).toBe(1);
        expect(gw.media).toHaveLength(2);
    });

    test('a storage that takes nothing: the answer is sent as before, the files with it', async ({ page }) => {
        research(FILES, saved);
        await paired(page);
        await page.evaluate(() => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (this: IDBObjectStore, v: unknown, k?: IDBValidKey) {
                if (this.name === 'queue') throw new DOMException('full', 'QuotaExceededError');
                return put.call(this, v, k);
            };
        });
        await answerWritten(page);
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(answerSheet(page)).toHaveCount(0);
        expect(gw.media).toHaveLength(2);
        expect(texts()).toHaveLength(1);
    });

    test('not known whether it was saved: it waits for the person, says so, and is discarded only when asked', async ({ page }) => {
        research(FILES, req => (req.p === 'waiting/T0007' && req.m === 'POST' ? { s: 409, body: { code: 'ask.unknown' } } : undefined));
        await paired(page);
        await answerWritten(page);
        await answerSheet(page).getByRole('button', { name: 'Send answer' }).click();
        await expect(page.locator('.toast', { hasText: 'It is not known whether an answer from this device was saved.' })).toBeVisible();
        await expect(row(page, 'T0007')).toContainText('An answer with files already waits on this device.');
        await row(page, 'T0007').getByRole('button', { name: 'Answer', exact: true }).click();
        await expect(list(page).locator('[data-kept="answer"]')).toContainText('not known whether it was saved');
        await online(page);
        await page.waitForTimeout(500);
        expect(texts()).toHaveLength(1);
        await list(page).locator('[data-act="answer-discard"]').click();
        await expect(page.locator('#confirmation-modal')).toContainText('The files will be deleted from this device');
        await page.locator('#confirmation-modal').getByRole('button', { name: 'Discard' }).click();
        await expect(page.locator('[data-kept]')).toHaveCount(0);
        await expect(row(page, 'T0007')).not.toContainText('already waits');
    });

    test('a research that announces no files for a task: no file choice, the text goes without a key', async ({ page }) => {
        research([], saved);
        await paired(page);
        await row(page, 'T0007').getByRole('button', { name: 'Answer', exact: true }).click();
        const sheet = answerSheet(page);
        await expect(sheet.locator('.phone-answer__pick')).toHaveCount(0);
        await expect(sheet).toContainText('on the computer with the research');
        await sheet.locator('textarea').fill('Fol. 12.');
        await sheet.getByRole('button', { name: 'Send answer' }).click();
        await expect(sheet).toHaveCount(0);
        expect(low(texts()[0].h)['x-strom-ask']).toBeUndefined();
        expect(gw.media).toEqual([]);
    });
});

test.describe('a second computer: an answer with files in the Research overview (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 1440, height: 900 } });

    test('the computer away while sending: the form ends, the answer waits and goes by itself, once', async ({ page }) => {
        research(FILES, saved);
        const task = { id: 'T0007', kind: 'archive', section: 'archive', phase: 'todo', what: 'Register N Mlýnky 1849–1860, fol. 12', at: at(30), person: 'P0001', actions: ['answer', 'file', 'sent'] };
        const base = gw.statusExtra;
        gw.features = [...gw.features ?? [], 'waiting.groups', 'waiting.sent'];
        gw.waiting = [task];
        gw.statusExtra = { ...base, accepts: { ...ACCEPTS, media: { ...ACCEPTS.media, task: true } }, waiting: [task] };
        await seedResearchPromoSeen(page);
        await seedWhatsNewSeen(page);
        await page.addInitScript(() => { try { localStorage.setItem('strom-tour-offered', '1'); localStorage.setItem('strom-device-home-line', 'hidden'); } catch { /* none */ } });
        await page.goto(gw.pairCode().url);
        await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
        await page.waitForFunction(() => Object.keys(window.Strom.DataManager.getData().persons).length > 0);
        await expect.poll(() => page.evaluate(() => !!window.Strom.UI.readDocumentAccepts()), { timeout: 15000 }).toBe(true);
        await page.evaluate(() => (window.Strom.UI as unknown as { researchActionOverview(): void }).researchActionOverview());
        const ov = page.locator('#research-overview');
        const item = ov.locator('li.research-overview__waiting-item[data-id="T0007"]');
        await expect(ov).toBeVisible();
        await item.locator('.research-overview__waiting-row').click();
        await item.locator('textarea').fill('Found on fol. 12.');
        await item.locator('input[type="file"]').setInputFiles([photo('fol-12.png', 1)]);
        await expect(item).toContainText('fol-12.png');
        gw.unreachable = true;
        await item.getByRole('button', { name: /^Send answer/ }).click();
        await expect(page.locator('.toast', { hasText: 'The answer waits on this device' })).toBeVisible({ timeout: 30000 });
        await expect(ov.locator('.waiting-answer textarea')).toHaveCount(0);
        await online(page);
        await expect.poll(() => state(page)).toBe('unreachable');
        gw.unreachable = false;
        await online(page);
        await expect.poll(() => texts().length, { timeout: 20000 }).toBe(1);
        expect(gw.media).toHaveLength(1);
        expect(low(gw.media[0].meta)['x-strom-answer-follows']).toBe('1');
    });
});

test.describe('originals and pages to read (en)', () => {
    test.use({ locale: 'en-US', timezoneId: 'UTC', viewport: { width: 390, height: 844 } });

    test('an original left waiting goes once the gateway takes originals', async ({ page }) => {
        research([]);
        await paired(page, false);
        await openTree(page);
        const jan = await page.evaluate(() => (Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.refn === 'P0001') as any).id);
        await page.evaluate(async ([id, tree]) => {
            const blob = new Blob(['abc'], { type: 'image/jpeg' });
            const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
            const treeId = window.Strom.DataManager.getCurrentTreeId();
            await new Promise<void>(resolve => {
                const req = indexedDB.open('strom-originals');
                req.onsuccess = () => {
                    const tx = req.result.transaction('originals', 'readwrite');
                    tx.objectStore('originals').put({ sha256: sha, treeId, researchId: tree, name: 'krest.jpg', mimeType: 'image/jpeg', bytes: 3, blob, personId: id,
                        orientation: 1, addedAt: Date.now() - 86_400_000, attempts: 0, sendAnyway: true }, `${treeId}:${sha}`);
                    tx.oncomplete = () => { req.result.close(); resolve(); };
                };
            });
        }, [jan, PYCH]);
        expect(await page.evaluate(() => window.Strom.UI.materialAvailable())).toBe(false);
        expect(gw.media).toEqual([]);
        research(FILES);
        await page.reload();
        await openTree(page);
        await expect.poll(() => gw.media.length, { timeout: 20000 }).toBe(1);
        expect(Buffer.from(gw.media[0].bytes).toString()).toBe('abc');
        expect(await page.evaluate(() => window.Strom.UI.materialAvailable())).toBe(true);
    });

    async function chosenPages(page: Page): Promise<void> {
        await expect.poll(() => page.evaluate(() => window.Strom.UI.readDocumentAccepts()?.ready), { timeout: 15000 }).toBe(true);
        await page.evaluate(() => window.Strom.UI.showReadDocumentDialog({}));
        await page.setInputFiles('#read-input', [photo('zapis-1.png', 7), photo('zapis-2.png', 8)]);
        await expect(page.locator('#read-document-modal .read-page')).toHaveCount(2);
    }

    test('the pages go sealed as pages to read, then the reading starts once', async ({ page }) => {
        research(FILES, req => (req.p === 'read' && req.m === 'POST' ? { s: 202, body: { id: READ_ID } } : undefined));
        await paired(page, false);
        await openTree(page);
        await chosenPages(page);
        expect(gw.media).toEqual([]);
        await page.locator('#read-document-modal [data-act="read"]').click();
        await expect.poll(() => gw.tunnelled.filter(r => r.p === 'read' && r.m === 'POST').length, { timeout: 15000 }).toBe(1);
        expect(gw.media.map(m => low(m.meta)['x-strom-read'])).toEqual(['1', '1']);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    test('the computer away: the pages wait, no reading starts by itself; opened again they are all there', async ({ page }) => {
        research(FILES, req => (req.p === 'read' && req.m === 'POST' ? { s: 202, body: { id: READ_ID } } : undefined));
        await paired(page, false);
        await openTree(page);
        await chosenPages(page);
        gw.unreachable = true;
        await page.locator('#read-document-modal [data-act="read"]').click();
        await expect(page.locator('.toast', { hasText: 'Pages to read wait on this device.' })).toBeVisible({ timeout: 30000 });
        // The window says what is so on a device: the computer away, the pages kept; nothing of the computer's research to open.
        const dialog = page.locator('#read-document-modal');
        await expect(dialog).toContainText('is not reachable.');
        await expect(dialog).toContainText('Pages to read wait on this device.');
        await expect(dialog).not.toContainText('while this window is open');
        await expect(dialog.locator('[data-act="open-research"]')).toHaveCount(0);
        await expect(dialog.locator('[data-act="retry"]')).toBeVisible();
        gw.unreachable = false;
        await page.reload();
        await openTree(page);
        await expect.poll(() => state(page), { timeout: 15000 }).toBe('connected');
        await expect(page.locator('.toast', { hasText: 'Pages to read wait on this device.' })).toBeVisible({ timeout: 15000 });
        expect(gw.tunnelled.filter(r => r.p === 'read' && r.m === 'POST')).toEqual([]);
        await expect.poll(() => page.evaluate(() => window.Strom.UI.readDocumentAccepts()?.ready), { timeout: 15000 }).toBe(true);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await list(page).locator('[data-act="read-open"]').click();
        await expect(page.locator('#read-document-modal .read-page')).toHaveCount(2);
        // Opened once more with its window open: its pages stay two, never read (and paid for) twice (157 N3).
        for (let i = 0; i < 2; i++) {
            await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
            await list(page).locator('[data-act="read-open"]').click();
            await page.waitForTimeout(300);
            await expect(page.locator('#read-document-modal .read-page')).toHaveCount(2);
        }
        await page.locator('#read-document-modal [data-act="read"]').click();
        await expect.poll(() => gw.tunnelled.filter(r => r.p === 'read' && r.m === 'POST').length, { timeout: 15000 }).toBe(1);
        expect(gw.media).toHaveLength(2);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    test('the computer away, then Try again: the reading starts once with its key', async ({ page }) => {
        research(FILES, req => (req.p === 'read' && req.m === 'POST' ? { s: 202, body: { id: READ_ID } } : undefined));
        await paired(page, false);
        await openTree(page);
        await chosenPages(page);
        gw.unreachable = true;
        await page.locator('#read-document-modal [data-act="read"]').click();
        const retry = page.locator('#read-document-modal [data-act="retry"]');
        await expect(retry).toBeVisible({ timeout: 30000 });
        // Back before the connection knows it: the window's own button sends, or the pages are in its input again.
        gw.unreachable = false;
        await page.locator('#read-document-modal').locator('[data-act="retry"], [data-act="read"]').first().click();
        await expect.poll(() => gw.tunnelled.filter(r => r.p === 'read' && r.m === 'POST').length, { timeout: 30000 }).toBe(1);
        expect(gw.media).toHaveLength(2);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(page.locator('[data-kept]')).toHaveCount(0);
    });

    test('a page that can no longer be read: said at the page, nothing sent, the rest can be read', async ({ page }) => {
        research(FILES, req => (req.p === 'read' && req.m === 'POST' ? { s: 202, body: { id: READ_ID } } : undefined));
        await paired(page, false);
        await openTree(page);
        await chosenPages(page);
        // As a photo deleted after it was chosen: its bytes are refused by the browser.
        await page.evaluate(() => {
            const gone = (f: Blob): boolean => (f as File).name === 'zapis-1.png';
            const read = Blob.prototype.arrayBuffer;
            Blob.prototype.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
                return gone(this) ? Promise.reject(new DOMException('gone', 'NotReadableError')) : read.call(this);
            };
            const slice = Blob.prototype.slice;
            Blob.prototype.slice = function (this: Blob, ...a: [number?, number?, string?]): Blob {
                if (gone(this)) throw new DOMException('gone', 'NotReadableError');
                return slice.apply(this, a);
            };
        });
        const dialog = page.locator('#read-document-modal');
        await dialog.locator('[data-act="read"]').click();
        await expect(dialog.locator('.read-page.is-refused .read-page-why')).toHaveText('The file can no longer be read on this device.');
        expect(gw.media).toEqual([]);
        await dialog.locator('[data-act="read"]').click();
        await expect.poll(() => gw.tunnelled.filter(r => r.p === 'read' && r.m === 'POST').length, { timeout: 15000 }).toBe(1);
        expect(gw.media).toHaveLength(1);
    });

    test('a research that announces no pages: reading a new file is not offered', async ({ page }) => {
        research(['ask', 'media.task', 'media.person']);
        await paired(page, false);
        await openTree(page);
        expect(await page.evaluate(() => window.Strom.UI.readDocumentAccepts())).toBeNull();
    });
});

test.describe('what waits fits (de)', () => {
    test.use({ locale: 'de-DE', timezoneId: 'UTC' });
    for (const width of [390, 1024, 1440]) {
        test(`at ${width}, light and dark: rows, their actions and the Connection's line`, async ({ page }) => {
            await page.setViewportSize({ width: 390, height: 844 });
            const what = 'Geburtsregister der Pfarrei Mlýnky-Oberbedlowitz 1849–1860, Folio 12 bis 14';
            research(FILES, req => (req.p === 'waiting/T0007' && req.m === 'POST' ? { s: 409, body: { code: 'ask.unknown' } } : undefined), what);
            await paired(page);
            await answerWritten(page, 'Antworten');
            await answerSheet(page).locator('.phone-answer__send').click();
            await expect(row(page, 'T0007')).toContainText('Eine Antwort mit Dateien wartet bereits auf diesem Gerät.');
            if (width === 390) await shot(page, 'p2b-zeile-de-390');
            await openTree(page);
            await page.setViewportSize({ width, height: width < 641 ? 844 : 900 });
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
                await expect(list(page).locator('[data-kept="answer"]')).toContainText(what);
                await expect(list(page).locator('[data-act="answer-again"]')).toHaveText('Erneut senden');
                const over = await list(page).evaluate(root => {
                    const edge = Math.min(root.getBoundingClientRect().right, innerWidth) + 1;
                    return [...root.querySelectorAll<HTMLElement>('*')].filter(el => { const r = el.getBoundingClientRect(); return r.width && r.right > edge || el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0; }).map(el => el.className)
                        .concat(document.documentElement.scrollWidth > innerWidth ? ['page'] : []);
                });
                expect(over).toEqual([]);
                // The sheet is up.
                await list(page).evaluate(el => Promise.all(document.getAnimations().map(a => a.finished.catch(() => undefined))).then(() => el.isConnected));
                await page.waitForTimeout(400);
                await shot(page, `p2b-wartet-de-${width}-${scheme}`);
                await page.evaluate(() => { window.Strom.UI.closeDeviceWaiting(); window.Strom.UI.showDeviceConnection(); });
                const line = page.locator('.device-conn-waiting');
                await expect(line).toContainText('2 Fotos');
                expect(await line.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
                await shot(page, `p2b-verbindung-de-${width}-${scheme}`);
                await line.click();
                await expect(list(page)).toBeVisible();
                await page.evaluate(() => window.Strom.UI.closeDeviceWaiting());
            }
        });
    }

    test('a file the research never takes: the form and what waits at 390, 1024 and 1440, light and dark (157 N1, N2)', async ({ page }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width: 390, height: 844 });
        research(FILES, saved, 'Geburtsregister der Pfarrei Mlýnky-Oberbedlowitz 1849–1860, Folio 12 bis 14');
        await paired(page);
        await answerWritten(page, 'Antworten');
        const sheet = answerSheet(page);
        const over = (root: Element): string[] => {
            const edge = Math.min(root.getBoundingClientRect().right, innerWidth) + 1;
            return [...root.querySelectorAll<HTMLElement>('*')].filter(el => { const r = el.getBoundingClientRect(); return r.width && getComputedStyle(el).position !== 'absolute' && (r.right > edge || el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0); }).map(el => `${el.tagName}.${el.className}`);
        };
        gw.onMedia = () => ({ s: 409, body: { code: 'waiting.image-unknown', missing: [31, 32] } });
        await sheet.locator('.phone-answer__send').click();
        await expect(sheet).toContainText('fol-12.png: Die Bildnummer fehlt', { timeout: 15000 });
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            expect(await sheet.evaluate(over)).toEqual([]);
            await shot(page, `n2-formular-de-390-${scheme}`);
        }
        // The same answer kept on the device: its file refused later.
        gw.unreachable = true;
        await sheet.locator('.phone-answer__send').click();
        await expect(sheet).toHaveCount(0, { timeout: 30000 });
        await online(page);
        await expect.poll(() => state(page)).toBe('unreachable');
        gw.unreachable = false;
        await online(page);
        await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
        await expect(list(page).locator('[data-act="answer-file-out"]')).toHaveText('Datei entfernen', { timeout: 20000 });
        await page.evaluate(() => window.Strom.UI.closeDeviceWaiting());
        await openTree(page);
        for (const width of [390, 1024, 1440]) {
            await page.setViewportSize({ width, height: width < 641 ? 844 : 900 });
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                await page.evaluate(() => window.Strom.UI.showDeviceWaiting());
                await expect(list(page).locator('[data-kept="answer"]')).toContainText('Die Bildnummer fehlt');
                expect(await list(page).evaluate(over)).toEqual([]);
                await page.waitForTimeout(400);
                await shot(page, `n1-wartet-de-${width}-${scheme}`);
                await page.evaluate(() => window.Strom.UI.closeDeviceWaiting());
            }
        }
    });

    test('the reading window with the computer away and with a page no longer readable, light and dark (157 K3.8)', async ({ page }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width: 390, height: 844 });
        research(FILES, undefined);
        await paired(page, false);
        await openTree(page);
        const dialog = page.locator('#read-document-modal');
        const each = async (name: string): Promise<void> => {
            for (const width of [390, 1024, 1440]) {
                await page.setViewportSize({ width, height: width < 641 ? 844 : 900 });
                for (const scheme of ['light', 'dark'] as const) {
                    await page.emulateMedia({ colorScheme: scheme });
                    await page.waitForTimeout(400);
                    expect(await dialog.evaluate(root => [...root.querySelectorAll<HTMLElement>('*')].filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.width > 1 && getComputedStyle(el).position !== 'absolute' && r.right > innerWidth + 1;
                    }).map(el => el.className))).toEqual([]);
                    await shot(page, `${name}-de-${width}-${scheme}`);
                }
            }
        };
        await expect.poll(() => page.evaluate(() => window.Strom.UI.readDocumentAccepts()?.ready), { timeout: 15000 }).toBe(true);
        await page.evaluate(() => window.Strom.UI.showReadDocumentDialog({}));
        await page.setInputFiles('#read-input', [photo('geburtsregister-mlynky-oberbedlowitz-folio-12.png', 7), photo('fol-13.png', 8)]);
        await page.evaluate(() => {
            const read = Blob.prototype.arrayBuffer;
            Blob.prototype.arrayBuffer = function (this: Blob): Promise<ArrayBuffer> {
                return (this as File).name?.startsWith('geburts') ? Promise.reject(new DOMException('gone', 'NotReadableError')) : read.call(this);
            };
        });
        await dialog.locator('[data-act="read"]').click();
        await expect(dialog.locator('.read-page-why')).toHaveText('Die Datei lässt sich auf diesem Gerät nicht mehr lesen.');
        await each('cteni-soubor');
        gw.unreachable = true;
        await dialog.locator('[data-act="read"]').click();
        await expect(dialog).toContainText('Seiten zum Lesen warten auf diesem Gerät.', { timeout: 30000 });
        await expect(dialog.locator('[data-act="retry"]')).toBeVisible();
        await each('cteni-nedostupny');
    });
});
