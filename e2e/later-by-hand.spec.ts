import { test, expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ago, CAPS, followManaged, launchedLinks, openOverview, overview, type ManagedBridge } from './live-directions-bridge.js';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';
import { startDeviceGateway, type FakeGateway } from './device-gateway.js';

/**
 * "Save by hand" at a task set aside until its images are tried again (0101, `waiting.later`): beside when that is,
 * in the queue, outside the directions and in a material's detail. It opens the manual task's own dialog, read from the
 * bridge when asked (GET waiting/<T…>); closed, nothing changes and nothing of the task waits for the person. All
 * its images saved: the task is in the queue without a reload; some: it stays set aside. Gone meanwhile: the dialog
 * closes. An older research: no button. A paired phone and computer. Invented data. `STROM_SHOTS_DIR`: screenshots.
 */

const LATER = { at: '2099-01-02T14:30:00Z', tries: 2, since: '2026-11-21T07:30:00Z', recordset: 'B0012', images: '12-13', says: 'put aside until 1/2 15:30, tried again by itself then — images 12-13 of B0012 not saved (tries: 2)' };
/** Set aside over something else than images: no browser of the agent's connected, an archive that does not answer. */
const NO_BROWSER = { at: LATER.at, tries: 1, since: LATER.since, says: 'zurückgestellt bis 2.1. 15:30, dann der nächste Versuch – kein Browser des Agenten war verbunden (Versuche: 1); sofort, sobald er in dieser Forschung eine Seite öffnet' };
const SILENT = { at: '2020-01-02T14:30:00Z', tries: 2, since: '2020-01-01T07:30:00Z', says: 'zurückgestellt bis 2.1. 15:30, dann der nächste Versuch – katalog.archiv.example antwortet nicht (Versuche: 2)' };
const LONG = 'Křestní matrika Lhota pod Smrkovem 1849–1866, zápis Josefa Fíška';
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: { taskImages: true } };
const PNG = readFileSync('e2e/fixtures/avatar.png');
const image = (name: string) => ({ name, mimeType: 'image/png', buffer: Buffer.concat([PNG, Buffer.from(name)]) });
const item = (missing = [12, 13]): Record<string, unknown> => ({
    id: 'T0104', what: LONG, kind: 'images', on: LATER.says, where: 'kniha N 12, snímky 12–13', doneWhen: 'snímky jsou uložené',
    url: 'https://archiv.example/kniha/12', actions: ['images', 'folder', 'hum'],
    inbox: { dir: 'inbox/T0104', have: 2 - missing.length, want: 2, missing, book: 'Křestní matrika N 12', images: '12–13' }, later: LATER,
});

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

interface Later { missing: number[]; gone: boolean; reads: number; puts: { task: string; image: string | null }[] }
interface Followed { b: ManagedBridge; r: Later }

async function follow(page: Page, opts: { features?: string[]; more?: Parameters<typeof followManaged>[1]; task?: Record<string, unknown> } = {}): Promise<Followed> {
    const r: Later = { missing: [12, 13], gone: false, reads: 0, puts: [] };
    const queue = [
        { id: 'T0103', text: 'Sčítání 1869', state: 'next' },
        { id: 'T0104', text: LONG, state: 'parked', later: LATER, ...opts.task },
        { id: 'T0106', text: 'Úmrtní matrika Lhota', state: 'parked', ...opts.task },
    ];
    const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
    const b = await followManaged(page, { queue, accepts: ACCEPTS, features: ['waiting.groups', 'waiting.answer', ...(opts.features ?? ['waiting.later'])], ...opts.more });
    await page.route(/\/waiting\/T0104(\?|$)/, async route => {
        if (route.request().method() !== 'GET') return route.fallback();
        r.reads++;
        await route.fulfill(r.gone ? { status: 404, headers: cors, body: JSON.stringify({ error: 'x', code: 'waiting.none' }) }
            : { status: 200, headers: cors, body: JSON.stringify({ item: item(r.missing), rev: 'h1' }) });
    });
    await page.route(/\/media\/[0-9a-f]{64}(\?|$)/, async route => {
        if (route.request().method() !== 'PUT') return route.fallback();
        const h = route.request().headers();
        r.puts.push({ task: h['x-strom-task'], image: h['x-strom-image'] ?? null });
        r.missing = r.missing.filter(n => String(n) !== h['x-strom-image']);
        const woken = r.missing.length === 0;
        if (woken) {
            const q = b.queue!;
            const at = q.findIndex(x => x.id === 'T0104');
            const [t] = q.splice(at, 1);
            q.unshift({ id: t.id, text: t.text, state: 'next' });
        }
        await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ task: { id: 'T0104', images: [], inbox: item(r.missing).inbox, woken, state: woken ? 'open' : 'parked' }, woken,
            image: Number(h['x-strom-image']), by: 'image', inbox: item(r.missing).inbox, added: ['M0101'], head: '' }) });
    });
    return { b, r };
}

const parked = (page: Page, id = 'T0104') => overview(page).locator(`.live-queue-row--parked[data-task="${id}"]`);
const byHand = (at: Locator) => at.locator('.live-later-by-hand');
const dialog = (page: Page) => page.locator('#waiting-dialog');
const waitingRows = (page: Page) => overview(page).locator('.research-overview__waiting-item, .live-waiting-row');

async function unfold(page: Page): Promise<void> {
    await openOverview(page);
    const toggle = overview(page).locator('.live-queue-toggle');
    if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
    await expect(parked(page)).toBeVisible();
}

test.describe('"Save by hand" in the queue (en)', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('opens the manual task\'s dialog; closed without saving nothing changes and nothing waits', async ({ page }) => {
        const { r } = await follow(page);
        await unfold(page);
        await expect(parked(page).locator('.live-queue-held')).toContainText('Put aside until 1/2 15:30, tried again by itself then — images 12-13 of B0012 not saved (tries: 2).');
        await expect(byHand(parked(page))).toHaveText('Save by hand');
        // No mark (the bridge), and only where the images are tried again.
        await expect(parked(page).locator('.live-queue-held .research-open-mark, .live-queue-held .research-ai-badge')).toHaveCount(0);
        await expect(byHand(parked(page, 'T0106'))).toHaveCount(0);
        expect(r.reads).toBe(0);
        await byHand(parked(page)).click();
        await expect(dialog(page).locator('.waiting-dialog__task')).toHaveText(LONG);
        await expect(dialog(page).locator('.waiting-upload')).toBeVisible();
        await expect(dialog(page).locator('.research-overview__deliver-web')).toHaveAttribute('href', 'https://archiv.example/kniha/12');
        await expect(waitingRows(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        await expect(overview(page)).toBeVisible();
        await expect(byHand(parked(page))).toBeVisible();
        await expect(waitingRows(page)).toHaveCount(0);
        expect(r.puts).toEqual([]);
        expect(await launchedLinks(page)).toEqual([]);
    });

    test('one of two images: it stays set aside; the last one: in the queue, its time gone, no reload', async ({ page }) => {
        const { r } = await follow(page);
        await unfold(page);
        await page.evaluate(() => { (window as unknown as { __same: boolean }).__same = true; });
        await byHand(parked(page)).click();
        await dialog(page).locator('.waiting-upload__input').setInputFiles([image('kniha_0012.png')]);
        await dialog(page).locator('.waiting-upload__send').click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="waiting-images"]')).toContainText('The task keeps waiting.');
        expect(r.puts).toEqual([{ task: 'T0104', image: '12' }]);
        await expect(byHand(parked(page))).toBeVisible();

        await byHand(parked(page)).click();
        await dialog(page).locator('.waiting-upload__input').setInputFiles([image('kniha_0013.png')]);
        await dialog(page).locator('.waiting-upload__send').click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="waiting-images"]').last()).toContainText('the task is back in the queue');
        await expect(parked(page)).toHaveCount(0);
        const row = overview(page).locator('.live-queue-row[data-task="T0104"]');
        await expect(row).toBeVisible();
        await expect(row.locator('.live-queue-held')).toHaveCount(0);
        await expect(waitingRows(page)).toHaveCount(0);
        expect(r.puts.map(p => p.image)).toEqual(['12', '13']);
        expect(await page.evaluate(() => (window as unknown as { __same?: boolean }).__same)).toBe(true);
    });

    test('set aside no more when asked: nothing opens, no error, the queue as the research says', async ({ page }) => {
        const { b, r } = await follow(page);
        await unfold(page);
        r.gone = true;
        b.queue = [{ id: 'T0104', text: LONG, state: 'next' }, ...b.queue!.filter(q => q.id !== 'T0104')];
        await byHand(parked(page)).click();
        await expect(parked(page)).toHaveCount(0);
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="waiting-failed"]')).toHaveCount(0);
    });

    test('the dialog open while the images come by themselves: it closes, the task is in the queue', async ({ page }) => {
        const { b, r } = await follow(page);
        await unfold(page);
        await byHand(parked(page)).click();
        await expect(dialog(page)).toBeVisible();
        r.gone = true;
        b.queue = [{ id: 'T0104', text: LONG, state: 'next' }, ...b.queue!.filter(q => q.id !== 'T0104')];
        b.head = 'f00dfeed0001';
        await expect(dialog(page)).toHaveCount(0, { timeout: 20000 });
        await expect(parked(page)).toHaveCount(0);
        await expect(page.locator('.toast[data-kind="waiting-failed"]')).toHaveCount(0);
    });

    test('the bridge does not answer: said, nothing opens', async ({ page }) => {
        await follow(page);
        await unfold(page);
        await page.route(/\/waiting\/T0104(\?|$)/, route => route.abort());
        await byHand(parked(page)).click();
        await expect(overview(page).getByText('The research did not answer.').first()).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
    });

    test('an older research, or one that takes no images: no button, the sentence as before', async ({ page }) => {
        await follow(page, { features: [] });
        await unfold(page);
        await expect(parked(page).locator('.live-queue-held')).toBeVisible();
        await expect(byHand(overview(page))).toHaveCount(0);
    });

    test('a narrow window of the computer: none, as at a manual task', async ({ page }) => {
        await follow(page);
        await unfold(page);
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(byHand(overview(page))).toHaveCount(0);
        await expect(parked(page).locator('.live-queue-held')).toBeVisible();
    });

    test('the overview\'s own window: the dialog opens in the main window', async ({ page }) => {
        const { r } = await follow(page);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        const row = popup.locator('.live-queue-row--parked[data-task="T0104"]');
        const head = popup.locator('.live-section__head[aria-controls="ov-sec-queue"]');
        await expect(head).toBeVisible();
        if (await head.getAttribute('aria-expanded') === 'false') await head.click();
        await expect(byHand(row)).toHaveText('Save by hand');
        await byHand(row).click();
        await expect(dialog(page).locator('.waiting-upload')).toBeVisible();
        await expect(dialog(popup)).toHaveCount(0);
        expect(r.reads).toBe(1);
    });

    test('outside the directions: at the branch\'s task set aside', async ({ page }) => {
        const branch = { id: 'B-P0031', person: 'P0002', via: { person: 'P0001', rel: 'sibling' }, nearest: 'G0001', tasks: 2, persons: 2, samples: [], mode: 'occasional', own: false };
        await follow(page, {
            features: ['waiting.later', 'directions.edit', 'directions.order', 'offLine.branches', 'queue.own'], task: { branch: 'B-P0031' },
            more: { caps: { ...CAPS, offLineBranches: true }, offLine: { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 2, queued: 0, ownTasks: 0, branches: [branch] } },
        });
        await openOverview(page);
        const section = overview(page).locator('.research-directions--managed');
        await section.locator('.research-offline__toggle').click();
        await section.locator('.research-offline__branch[data-branch="B-P0031"] .research-offline__expand').click();
        const row = section.locator('.research-offline__task.is-parked[data-task="T0104"]');
        await expect(byHand(row)).toHaveText('Save by hand');
        await expect(byHand(section)).toHaveCount(1);
        await byHand(row).click();
        await expect(dialog(page).locator('.waiting-upload')).toBeVisible();
    });
});

test.describe('"Save by hand": every width and theme (de)', () => {
    test.use({ locale: 'de-DE' });
    for (const dark of [false, true]) {
        test(`1440 and 1024, ${dark ? 'dark' : 'light'}: the whole button, nothing wider than its box`, async ({ page }) => {
            await page.setViewportSize({ width: 1440, height: 900 });
            await follow(page);
            await page.evaluate(([d]) => {
                (window.Strom as unknown as { SettingsManager: { setTheme(t: string): void } }).SettingsManager.setTheme(d ? 'dark' : 'light');
                window.Strom.UI.setLanguage('de' as never);
            }, [dark]);
            await unfold(page);
            for (const width of [1440, 1024]) {
                await page.setViewportSize({ width, height: 900 });
                await expect(byHand(parked(page))).toHaveText('Manuell speichern');
                expect(await parked(page).locator('.live-queue-held').evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                await parked(page).scrollIntoViewIfNeeded();
                await shot(page, `fronta-de-${width}-${dark ? 'tmavy' : 'svetly'}`);
                await byHand(parked(page)).click();
                const box = dialog(page).locator('.waiting-dialog');
                await expect(box).toBeVisible();
                expect(await box.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                await shot(page, `okno-de-${width}-${dark ? 'tmavy' : 'svetly'}`);
                await page.keyboard.press('Escape');
            }
        });
    }
});

test.describe('set aside over something else than images (de)', () => {
    test.use({ locale: 'de-DE', viewport: { width: 1440, height: 900 } });
    for (const dark of [false, true]) {
        test(`why and when as the research says it, no "Save by hand", nothing waits; 1440, 1024 and 390, ${dark ? 'dark' : 'light'}`, async ({ page }) => {
            const { b, r } = await follow(page, { task: { later: NO_BROWSER } });
            b.queue!.find(q => q.id === 'T0106')!.later = SILENT;
            await page.evaluate(d => {
                (window.Strom as unknown as { SettingsManager: { setTheme(t: string): void } }).SettingsManager.setTheme(d ? 'dark' : 'light');
                window.Strom.UI.setLanguage('de' as never);
            }, dark);
            await unfold(page);
            const note = (id: string) => parked(page, id).locator('.live-queue-held');
            await expect(note('T0104')).toHaveText(`Z${NO_BROWSER.says.slice(1)}.`);
            await expect(note('T0106')).toHaveText(`Z${SILENT.says.slice(1)}. Dieser Zeitpunkt ist vorbei; nächster Versuch beim nächsten Lauf.`);
            await expect(byHand(overview(page))).toHaveCount(0);
            await expect(waitingRows(page)).toHaveCount(0);
            for (const width of [1440, 1024, 390]) {
                await page.setViewportSize({ width, height: 900 });
                for (const id of ['T0104', 'T0106']) {
                    await expect(note(id)).toBeVisible();
                    expect(await note(id).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
                await parked(page).scrollIntoViewIfNeeded();
                await shot(page, `pricina-de-${width}-${dark ? 'tmavy' : 'svetly'}`);
            }
            expect(r.reads).toBe(0);
        });
    }

    test('outside the directions and in the overview\'s own window: the same sentence, no button', async ({ page }) => {
        const branch = { id: 'B-P0031', person: 'P0002', via: { person: 'P0001', rel: 'sibling' }, nearest: 'G0001', tasks: 2, persons: 2, samples: [], mode: 'occasional', own: false };
        await follow(page, {
            features: ['waiting.later', 'directions.edit', 'directions.order', 'offLine.branches', 'queue.own'], task: { branch: 'B-P0031', later: NO_BROWSER },
            more: { caps: { ...CAPS, offLineBranches: true }, offLine: { mode: 'occasional', own: false, share: 10, suggest: true, tasks: 2, queued: 0, ownTasks: 0, branches: [branch] } },
        });
        await openOverview(page);
        const section = overview(page).locator('.research-directions--managed');
        await section.locator('.research-offline__toggle').click();
        await section.locator('.research-offline__branch[data-branch="B-P0031"] .research-offline__expand').click();
        await expect(section.locator('.research-offline__task.is-parked[data-task="T0104"] .research-offline__task-held')).toHaveText(`Z${NO_BROWSER.says.slice(1)}.`);
        await expect(byHand(section)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        const row = popup.locator('.live-queue-row--parked[data-task="T0104"]');
        const head = popup.locator('.live-section__head[aria-controls="ov-sec-queue"]');
        await expect(head).toBeVisible();
        if (await head.getAttribute('aria-expanded') === 'false') await head.click();
        await expect(row.locator('.live-queue-held')).toHaveText(`Z${NO_BROWSER.says.slice(1)}.`);
        await expect(byHand(row)).toHaveCount(0);
    });
});

// ==================== A PAIRED DEVICE ====================

const PYCH = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const SHA = createHash('sha256').update(PNG).digest('hex');
const DEVICE_GED = [
    '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${PYCH}`, '1 _STROM_HEAD 3c7a9e1f05b2',
    '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
    '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '1 REFN P0001', '0 TRLR',
].join('\n');

test.describe('"Save by hand" on a paired phone: the material\'s detail', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    let gw: FakeGateway;
    test.beforeEach(async () => { gw = await startDeviceGateway(); });
    test.afterEach(async () => { await gw.close(); });

    for (const { dark, may } of [{ dark: false, may: true }, { dark: true, may: true }, { dark: false, may: false }]) {
        test(`390, ${dark ? 'dark' : 'light'}: ${may ? 'read and sent through the gateway' : 'a device without the right to add images has no button'}`, async ({ page }) => {
            const queue: Record<string, unknown>[] = [{ id: 'T0104', text: LONG, state: 'parked', later: LATER }];
            gw.trees = [{ id: PYCH, name: 'Pýchavkovi z Mlýnků', archive: false }];
            gw.actions = may ? ['ask', 'media.task'] : ['ask'];
            gw.features = ['waiting.answer', 'waiting.later', 'device.gateway', 'material.list', 'material.assign', 'material.thumb', 'task.instruction'];
            gw.statusExtra = { accepts: { ...ACCEPTS, media: { max: 50 * 1024 * 1024, taskImages: true, tasks: 'open' } }, queue };
            gw.onMedia = () => {
                queue.splice(0, 1, { id: 'T0104', text: LONG, state: 'next' });
                return { s: 200, body: { task: 'T0104', image: 12, by: 'image', woken: true, inbox: item([]).inbox, added: ['M0101'], head: '' } };
            };
            gw.onTunnel = (req) => {
                if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: DEVICE_GED };
                if (req.p === 'waiting/T0104' && req.m === 'GET') return { s: 200, body: { item: { ...item([12]), inbox: { ...(item([12]).inbox as object), want: 1, have: 0 } }, rev: 'h1' } };
                if (req.p === 'material') {
                    return { s: 200, body: { files: [{ id: 'I0001', name: 'kniha.png', sha: SHA, mime: 'image/png', bytes: PNG.length, at: ago(600), persons: ['P0001'],
                        state: 'processed', kind: 'photo', title: 'Kniha', tasks: [{ id: 'T0104', state: 'parked' }] }], batches: [], people: { P0001: 'Jan Pýchavka' } } };
                }
                if (req.p === `media/${SHA}`) return { s: 200, h: { 'Content-Type': 'image/png' }, body: new Uint8Array(PNG) };
                return undefined;
            };
            await seedResearchPromoSeen(page);
            await seedWhatsNewSeen(page);
            await page.addInitScript(() => { localStorage.setItem('strom-tour-offered', '1'); localStorage.setItem('strom-device-home-line', 'hidden'); });
            await page.goto(gw.pairCode().url);
            await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
            await page.waitForFunction(() => Object.keys(window.Strom.DataManager.getData().persons).length > 0);
            await page.evaluate(d => {
                (window.Strom as unknown as { SettingsManager: { setTheme(t: string): void } }).SettingsManager.setTheme(d ? 'dark' : 'light');
                window.Strom.UI.setLanguage('de' as never);
                (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({});
            }, dark);
            await page.locator('#materials-modal .mw-tile[data-key="m:I0001"]').click();
            await page.locator('#image-viewer-panel .mv-more').click();
            const task = page.locator('#image-viewer-panel .mv-tasks li[data-task="T0104"]');
            await expect(task.locator('.mv-task-later')).toBeVisible({ timeout: 15000 });
            if (may) await shot(page, `material-de-390-${dark ? 'tmavy' : 'svetly'}`);
            if (!may) {
                await expect(byHand(task)).toHaveCount(0);
                return;
            }
            await byHand(task).click();
            const box = dialog(page).locator('.waiting-dialog');
            await expect(box).toBeVisible();
            expect(await box.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
            await shot(page, `okno-de-390-${dark ? 'tmavy' : 'svetly'}`);
            // Escape closes the dialog alone, the viewer stays.
            await page.keyboard.press('Escape');
            await expect(dialog(page)).toHaveCount(0);
            await expect(byHand(task)).toBeVisible();
            await byHand(task).click();
            await box.locator('.waiting-upload__input').setInputFiles([image('kniha_0012.png')]);
            await box.locator('.waiting-upload__send').click();
            await expect(dialog(page)).toHaveCount(0);
            await expect(page.locator('.toast[data-kind="waiting-images"]')).toBeVisible();
            await shot(page, `material-po-ulozeni-de-390-${dark ? 'tmavy' : 'svetly'}`);
            await expect(task).toBeVisible();
            await expect(task.locator('.mv-task-later')).toHaveCount(0);
            await expect(byHand(task)).toHaveCount(0);
            expect(gw.media.map(m => Object.fromEntries(Object.entries(m.meta).map(([k, v]) => [k.toLowerCase(), v]))['x-strom-task'])).toEqual(['T0104']);
        });
    }
});
