import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';
import { fakeFinds, fakeGlance, startDeviceGateway, type FakeGateway, type TunnelReply } from './device-gateway.js';
import { bodyOf } from './device-decide.js';
import type { DeviceRequest } from '../src/device/device-crypto';

/**
 * The archives on a device of the home network (spec 206 §7): their window from a phone's Research screen and from
 * the research's menu on a tablet or a second computer, only where the research says `archives.device`; an older
 * gateway: that they are seen on the computer; a research without archives: nothing. A device makes a way only
 * stricter, takes a signature back and never asks for one. The answers are the bridge's real ones
 * (src/__tests__/fixtures/research-archives-bridge.json), invented archives only. `STROM_SHOTS_DIR`: screenshots.
 */

const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pýchavkovi z Mlýnků';
const PC = 'Pracovna';
/** ~30 characters without a space to break at. */
const LONG_PC = 'Schreibtisch-Arbeitszimmer-Mac';
const T = new Date('2026-12-27T10:30:00Z');
type Lang = 'cs' | 'en' | 'de' | 'pl';
type Item = Record<string, unknown> & { key: string; route: string; allowed: string[] };
interface Sample { status: number; body: Record<string, unknown> }
const SAMPLES = JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/research-archives-bridge.json', import.meta.url), 'utf8')) as Record<string, Sample>;
const sample = (no: string): Sample => structuredClone(Object.entries(SAMPLES).find(([k]) => k.startsWith(`${no}-`))![1]);
const reply = (no: string): TunnelReply => { const s = sample(no); return { s: s.status, body: s.body }; };

function ged(): string {
    return [
        '0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 25 NOV 2026', `1 _STROM_TREE ${TREE}`, '1 _STROM_HEAD 3c7a9e1f05b2',
        '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8',
        '0 @P0001@ INDI', '1 NAME Jan /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1851', '1 REFN P0001', '1 FAMS @F0001@',
        '0 @P0002@ INDI', '1 NAME Marie /Bedlová/', '1 SEX F', '1 BIRT', '2 DATE 1855', '1 REFN P0002', '1 FAMS @F0001@',
        '0 @P0003@ INDI', '1 NAME Josef /Pýchavka/', '1 SEX M', '1 BIRT', '2 DATE 1880', '1 REFN P0003', '1 FAMC @F0001@',
        '0 @F0001@ FAM', '1 HUSB @P0001@', '1 WIFE @P0002@', '1 CHIL @P0003@',
        '0 TRLR',
    ].join('\n');
}

interface Research {
    list: { rev: string; common: string; items: Item[] } & Record<string, unknown>;
    /** Every request of the archives, writes with their body. */
    asked: DeviceRequest[];
    /** The next answers of `archives/<what>` instead of the usual one. */
    refuse: Record<string, TunnelReply>;
}

const BOTH = ['archives.app', 'archives.device'];
let gw: FakeGateway;
let r: Research;

function research(features: string[]): void {
    gw.trees = [{ id: TREE, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: PC };
    gw.glance = fakeGlance({ id: TREE, name: NAME });
    gw.finds = (_tree: string, q: Record<string, string>) => fakeFinds(q.since);
    gw.features = features;
    gw.clockOffsetMs = T.getTime() - Date.now();
    r = { list: sample('08').body as Research['list'], asked: [], refuse: {} };
    const part = (): Record<string, unknown> => ({ total: r.list.items.length, used: 1, common: r.list.common, commonAffected: r.list.commonAffected, rev: r.list.rev });
    let n = 0;
    gw.onTunnel = (req): TunnelReply | undefined => {
        if (req.p === 'tree.ged') return { s: 200, h: { 'Content-Type': 'text/plain; charset=utf-8' }, body: ged() };
        if (req.p === 'status') {
            return { s: 200, body: {
                ok: true, tree: { id: TREE, name: NAME }, head: '3c7a9e1f05b2', links: ['send', 'open', 'live', 'app', 'setup'],
                accepts: { mode: 'research', sync: { auto: 'off' } }, inbox: { trees: [], material: 0 }, lastIntake: null, sends: [],
                features: ['device.gateway', 'glance', 'finds', 'material.list', ...features], waiting: [], working: [], runs: [], queue: [],
                device: { id: gw.devices[0]?.id, name: 'iPad', kind: 'tablet', actions: ['device.rename', 'device.unpair'] },
                ...(features.includes('archives.app') ? { archives: part() } : {}),
            } };
        }
        if (!/^(?:status\/)?archives/.test(req.p)) return undefined;
        r.asked.push(structuredClone(req));
        if (req.p === 'status/archives') return { s: 200, body: { archives: part() } };
        if (req.p === 'archives') return { s: 200, body: r.list };
        const what = req.p.slice('archives/'.length);
        if (r.refuse[what]) return r.refuse[what];
        const body = bodyOf<{ key?: string; route?: string; value?: string }>(req);
        const at = r.list.items.findIndex(i => i.key === body.key);
        r.list.rev = `rev-${++n}`;
        if (what === 'route') {
            r.list.items[at] = { ...r.list.items[at], route: body.route!, by: 'person', decided: { at: T.toISOString(), where: 'app' } };
            return { s: 200, body: { item: r.list.items[at], requeued: 0, rev: r.list.rev } };
        }
        if (what === 'common') {
            r.list.common = body.value!;
            return { s: 200, body: { common: body.value, affected: 3, requeued: 0, rev: r.list.rev } };
        }
        if (what === 'revoke') {
            const item = (sample('34').body as { item: Item }).item;
            r.list.items[at] = item;
            return { s: 200, body: { item, rev: r.list.rev } };
        }
        return reply('18');
    };
}
const writes = (): { p: string; b: unknown }[] => r.asked.filter(q => q.m === 'POST').map(q => ({ p: q.p, b: bodyOf(q) }));

async function open(page: Page, o: { width: number; height: number; lang?: Lang; dark?: boolean }): Promise<void> {
    await page.clock.setFixedTime(T);
    await page.setViewportSize({ width: o.width, height: o.height });
    if (o.dark) await page.emulateMedia({ colorScheme: 'dark' });
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    if (o.lang) await seedSetting(page, 'language', o.lang);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom.map.timeTipSeen', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
}

const screen = (page: Page) => page.locator('#phone-research');
const entry = (page: Page) => page.locator('#phone-research-archives');
const win = (page: Page) => page.locator('#research-archives-modal');
const rows = (page: Page) => win(page).locator('.archives-row');
const row = (page: Page, key: string) => win(page).locator(`.archives-row[data-archive="${key}"]`);
const ways = (page: Page) => win(page).locator('input[name="archives-way"], input[type="radio"]').evaluateAll(els => els.map(e => (e as HTMLInputElement).value));

/** The research's menu with "Other actions" unfolded: the toolbar's, or the More sheet's page. */
async function openMenu(page: Page): Promise<void> {
    await expect(page.locator('.person-card', { hasText: 'Josef' }).first()).toBeVisible({ timeout: 15000 });
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        const id = tm.getActiveTreeId()!;
        tm.patchResearchLink(id, { sendMode: 'manual' });
        localStorage.setItem(`strom-research-auto:${id}`, JSON.stringify({ modeAsked: true, skipPreview: true, placesOffer: 'done' }));
        window.Strom.UI.refreshActionMenuBadges();
    });
    // The bridge's own status, with its features, is known.
    await expect.poll(() => page.evaluate(() => {
        const ui = window.Strom.UI as unknown as { archivesStatus(id: string): { features?: string[] } | null; activeResearchId(): string | null };
        return ui.archivesStatus(ui.activeResearchId() ?? '')?.features?.includes('glance') ?? false;
    }), { timeout: 15000 }).toBe(true);
    if (await page.locator('#research-menu-btn').isVisible()) {
        await page.locator('#research-menu-btn').click();
    } else {
        await page.locator('#bb-view-more').click();
        await page.locator('#research-sheet-all').click();
    }
    await expect(page.locator('#research-item-overview')).toBeVisible();
    const more = page.locator('#research-item-more');
    if (await more.getAttribute('aria-expanded') !== 'true') await more.click();
    await expect(page.locator('#research-item-materials')).toBeVisible();
}

async function tidy(page: Page): Promise<void> {
    const over = await page.evaluate(() => {
        const out: string[] = [];
        if (document.documentElement.scrollWidth > window.innerWidth) out.push('page');
        const root = document.querySelector('#research-archives-modal .archives-window') ?? document.querySelector('#phone-research');
        if (!root) return ['(none)'];
        const edge = Math.min(root.getBoundingClientRect().right, window.innerWidth) + 1;
        for (const el of [root, ...root.querySelectorAll('*')] as HTMLElement[]) {
            const b = el.getBoundingClientRect();
            if (b.width && b.right > edge) out.push(`${el.className || el.tagName} ${Math.round(b.right)} > ${Math.round(edge)}`);
        }
        return out;
    });
    expect(over).toEqual([]);
}

/** Nothing of a signature to give (a signed archive only says so), nothing of the terminal or of an agent. */
async function nothingToSign(page: Page): Promise<void> {
    await expect(page.locator('#archives-own-risk, .archives-sign, #archives-sign-start')).toHaveCount(0);
    await expect(win(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
    await expect(win(page)).not.toContainText(/this computer/i);
}

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.STROM_SHOTS_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`), animations: 'disabled' });
}

test.beforeEach(async () => { gw = await startDeviceGateway(); });
test.afterEach(async () => { await gw.close(); });

test.describe('a phone', () => {
    test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });
    const PHONE = { width: 390, height: 844 };

    test('Archives under the diary and queue: the window as a sheet, a detail, closed back on the screen', async ({ page }) => {
        research(BOTH);
        r.list.items.push({
            ...structuredClone(r.list.items.find(i => i.key === 'lhotka')!), key: 'podlesi.example', name: 'Ukázkový archiv Podlesí', hosts: ['podlesi.example'],
            route: 'manual', by: 'strom', allowed: ['manual'], archiveAllows: ['manual'], defaultRoute: 'manual', reason: { kind: 'unknown' }, used: false,
            kept: { host: 'podlesi.example', level: 'manual', normally: 'restricted', unknown: true, by: 'strom', at: '2026-12-01T10:00:00.000Z', holds: [], back: true },
        });
        await open(page, PHONE);
        await expect(entry(page)).toBeVisible({ timeout: 15000 });
        await expect(entry(page)).toHaveText('Archives');
        await expect(screen(page).locator('.phone-research__only')).toBeHidden();
        // Nothing of the archives is read before their window opens.
        expect(r.asked.filter(q => q.p === 'archives')).toEqual([]);
        expect((await entry(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await entry(page).tap();
        await expect(rows(page)).toHaveCount(15);
        await expect(win(page)).toContainText('applies to every research on the computer Pracovna');
        // A sheet from the bottom: 94 % of the height, rows of 44 px.
        const box = (await win(page).locator('.archives-window').boundingBox())!;
        expect(Math.round(box.y + box.height)).toBe(844);
        expect(box.height / 844).toBeCloseTo(0.94, 2);
        expect((await rows(page).first().boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await nothingToSign(page);
        await tidy(page);
        // The states narrow the list here too (spec 211 K4.7): only reading.
        const state = (s: string) => win(page).locator(`.state-filter [data-state-filter="${s}"]`);
        const hand = Number(await state('hand').locator('.hd-chip-n').textContent());
        await state('hand').tap();
        await expect(rows(page)).toHaveCount(hand);
        expect(hand).toBeLessThan(15);
        await tidy(page);
        await state('').tap();
        await expect(rows(page)).toHaveCount(15);
        await row(page, 'lhotka').tap();
        await expect(page.locator('#research-archives-title')).toHaveText('Ukázkový archiv Lhotka');
        await expect(win(page)).toContainText('in Chrome on the computer Pracovna');
        await tidy(page);
        await expect(page.locator('#research-archives-done')).toHaveText('Back to the list of archives');
        await page.locator('#research-archives-done').tap();
        await expect(row(page, 'lhotka')).toBeFocused();
        // Kept stricter by strom (B096): why, and that the return is on the computer only.
        await row(page, 'podlesi.example').tap();
        await expect(win(page)).toContainText('Strom stored the stricter way itself');
        await expect(win(page)).toContainText('A return to the usual treatment is possible only on the computer Pracovna.');
        await expect(page.locator('#archives-kept-back')).toHaveCount(0);
        await tidy(page);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(screen(page)).toBeVisible();
        await expect(entry(page)).toBeFocused();
        expect(writes()).toEqual([]);
    });

    test('without archives.device: that they are seen on the computer; an older research: not a word', async ({ page }) => {
        research(['archives.app']);
        await open(page, PHONE);
        await expect(screen(page).locator('.phone-research__only')).toHaveText('Archives are shown only on the computer with the research.', { timeout: 15000 });
        await expect(entry(page)).toBeHidden();
        await tidy(page);
        expect(r.asked.filter(q => q.p.startsWith('archives'))).toEqual([]);
    });

    test('an older research: not a word of archives', async ({ page }) => {
        research([]);
        await open(page, PHONE);
        await expect(screen(page).locator('[data-act="overview"]')).toBeVisible({ timeout: 15000 });
        await expect.poll(() => gw.tunnelled.filter(q => q.p === 'glance').length).toBeGreaterThan(0);
        await expect(entry(page)).toBeHidden();
        await expect(screen(page).locator('.phone-research__only')).toBeHidden();
        expect(r.asked).toEqual([]);
    });
});

for (const device of [
    { name: 'a tablet (touch, 1024)', use: { hasTouch: true }, size: { width: 1024, height: 768 } },
    { name: 'a second computer (1440)', use: {}, size: { width: 1440, height: 900 } },
]) {
    test.describe(device.name, () => {
        test.use({ ...device.use, locale: 'en-US' });

        test('from the research\'s menu, without a mark', async ({ page }) => {
            research(BOTH);
            await open(page, device.size);
            await openMenu(page);
            const item = page.locator('#research-item-archives');
            await expect(item).toHaveText('Archives…');
            await expect(item.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
            await item.click();
            await expect(rows(page)).toHaveCount(14);
            await expect(win(page)).toContainText('on the computer Pracovna');
            await nothingToSign(page);
            await tidy(page);
        });

        test('without archives.device a greyed item says where; an older research has none', async ({ page }) => {
            research(['archives.app']);
            await open(page, device.size);
            await openMenu(page);
            const item = page.locator('#research-item-archives-computer');
            await expect(item).toContainText('Archives are shown only on the computer with the research.');
            await expect(item).toHaveAttribute('aria-disabled', 'true');
            await expect(page.locator('#research-item-archives')).toHaveCount(0);
            expect(r.asked.filter(q => q.p.startsWith('archives'))).toEqual([]);
        });

        test('an older research: no item', async ({ page }) => {
            research([]);
            await open(page, device.size);
            await openMenu(page);
            await expect(page.locator('#research-item-materials')).toBeVisible();
            await expect(page.locator('#research-item-archives, #research-item-archives-computer')).toHaveCount(0);
        });
    });
}

test.describe('what a device changes', () => {
    test.use({ hasTouch: true, isMobile: true, locale: 'en-US' });

    async function openList(page: Page): Promise<void> {
        await open(page, { width: 390, height: 844 });
        await expect(entry(page)).toBeVisible({ timeout: 15000 });
        await entry(page).tap();
        await expect(rows(page)).toHaveCount(14);
    }
    const MILDER = 'The way can be changed otherwise on the computer with the research.';

    test('a way only stricter; then a milder one is the computer\'s', async ({ page }) => {
        research(BOTH);
        await openList(page);
        await row(page, 'lhotka').tap();
        expect(await ways(page)).toEqual(['default', 'slow', 'browser', 'manual']);
        await expect(win(page)).not.toContainText(MILDER);
        await win(page).locator('label', { has: page.locator('input[value="manual"]') }).tap();
        await expect.poll(writes).toEqual([{ p: 'archives/route', b: { key: 'lhotka', route: 'manual' } }]);
        // Now by hand: nothing left to choose here, the rest is the computer's.
        await expect(win(page)).toContainText(MILDER);
        expect(await ways(page)).toEqual(['manual']);
        await nothingToSign(page);
        await tidy(page);
        // By hand by the archive's own terms: no word of another way.
        await page.keyboard.press('Escape');
        await row(page, 'rucni.example').tap();
        await expect(page.locator('#research-archives-title')).not.toHaveText('Archives');
        await expect(win(page)).not.toContainText(MILDER);
        await nothingToSign(page);
    });

    test('a milder way refused by the gateway: the way on the computer, the choice back, no retry', async ({ page }) => {
        research(BOTH);
        await openList(page);
        await row(page, 'vesela.example').tap();
        r.refuse.route = reply('27');
        await win(page).locator('label', { has: page.locator('input[value="manual"]') }).tap();
        await expect(win(page)).toContainText('a milder way can be chosen only on the computer with the research');
        await expect(win(page)).toContainText('strom allow archive vesela.example --way browser');
        await expect(win(page).locator('input[value="manual"]')).not.toBeChecked();
        await expect(win(page).getByRole('button', { name: /try again/i })).toHaveCount(0);
        await tidy(page);
        // The settings of the archives cannot be read: said without a path of the computer.
        r.refuse.route = reply('38');
        await win(page).locator('label', { has: page.locator('input[value="manual"]') }).tap();
        await expect(win(page)).toContainText(/settings of archives/i);
        await expect(win(page)).not.toContainText(/\/Users|\.json/);
        await tidy(page);
    });

    test('the common choice only stricter; by hand only a text', async ({ page }) => {
        research(BOTH);
        await openList(page);
        await expect(win(page).locator('[data-common]')).toHaveCount(3);
        await win(page).locator('[data-common="ask"]').tap();
        await expect.poll(writes).toEqual([{ p: 'archives/common', b: { value: 'ask' } }]);
        await expect(win(page).locator('[data-common]')).toHaveCount(2);
        await expect(win(page).locator('[data-common="auto"]')).toHaveCount(0);
        await expect(win(page)).toContainText(MILDER);
        await win(page).locator('[data-common="manual"]').tap();
        await expect(win(page).locator('.archives-common-now')).toHaveText('By hand only');
        await expect(win(page).locator('[data-common]')).toHaveCount(0);
        await expect(win(page)).toContainText(MILDER);
        expect(writes()).toHaveLength(2);
        await tidy(page);
    });

    test('a signed archive: said, the page of its terms a link, taken back by one tap; never one to sign', async ({ page }) => {
        research([...BOTH, 'archives.sign.scope']);
        const signed = r.list.items.find(i => i.route === 'signed')!;
        signed.signed = { ...signed.signed as object, quoteAtSign: 'Words of that day.', sourceAtSign: 'https://podepsana.example/terms-2026' };
        // Even a bridge that would offer one: not on a device.
        for (const i of r.list.items) if (i.route === 'manual') i.signable = true;
        await openList(page);
        await row(page, 'zalhoti').tap();
        await expect(win(page)).toContainText(/Signed on .* on the computer Pracovna/);
        await expect(win(page).locator('a[href="https://podepsana.example/terms-2026"]')).toHaveCount(1);
        await tidy(page);
        // What it covers is said here too, without a way to a wider one (spec 211).
        await expect(win(page)).toContainText('The signature covers only images');
        await page.locator('#archives-revoke').tap();
        await expect(page.locator('#archives-revoke')).toHaveCount(0);
        expect(writes()).toEqual([{ p: 'archives/revoke', b: { key: 'zalhoti' } }]);
        await expect(page.locator('#archives-own-risk')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await row(page, 'rucni.example').tap();
        await nothingToSign(page);
        expect(r.asked.some(q => q.p === 'archives/sign')).toBe(false);
    });
});

/** The walk of every screen (390, 1024, 1440; light, dark; four languages; a computer of 30 characters). */
for (const w of [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 1440, height: 900 }]) {
    test.describe(`nothing overflows at ${w.width}`, () => {
        test.use(w.width < 641 ? { hasTouch: true, isMobile: true } : w.width <= 1024 ? { hasTouch: true } : {});
        for (const lang of (w.width === 1440 ? ['de'] : ['cs', 'en', 'de', 'pl']) as Lang[]) {
            for (const dark of [false, true]) {
                test(`${lang}${dark ? ', dark' : ''}`, async ({ page }) => {
                    research(BOTH);
                    gw.computer = { name: '127.0.0.1', label: LONG_PC };
                    await open(page, { ...w, lang, dark });
                    const name = (s: string): string => `${w.width}-${lang}-${dark ? 'dark' : 'light'}-${s}`;
                    if (w.width < 641) {
                        await expect(entry(page)).toBeVisible({ timeout: 15000 });
                        await entry(page).scrollIntoViewIfNeeded();
                        await tidy(page);
                        await shot(page, name('0-entry'));
                        await entry(page).tap();
                    } else {
                        await openMenu(page);
                        await shot(page, name('0-entry'));
                        await page.locator('#research-item-archives').click();
                    }
                    await expect(rows(page)).toHaveCount(14);
                    await expect(win(page)).toContainText(LONG_PC);
                    await tidy(page);
                    await shot(page, name('1-list'));
                    for (const [i, key] of ['lhotka', 'horni.example', 'zalhoti', 'rucni.example'].entries()) {
                        await row(page, key).click();
                        await expect(rows(page)).toHaveCount(0);
                        await tidy(page);
                        await expect(page.locator('#archives-own-risk')).toHaveCount(0);
                        await shot(page, name(`${i + 2}-${key.split('.')[0]}`));
                        await page.keyboard.press('Escape');
                    }
                });
            }
        }
    });
}
