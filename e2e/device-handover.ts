import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { answerHandover, handoverFake, type HandoverFake } from '../src/__tests__/helpers/handover-fake';
import { sha256Hex } from '../src/device/device-crypto';
import { buildZip } from '../src/zip';
import { fakeGlance, startDeviceGateway, type FakeGateway } from './device-gateway';
import { seedResearchPromoSeen, seedWhatsNewSeen } from './helpers.js';

/**
 * A handed-over task on a paired phone (spec 201 §5), over the fake device gateway: the research's answers come from the
 * same stand-in as the computer's tests, the file goes by blocks through `PUT device/media`. Shared by
 * device-handover.spec.ts (Chromium) and mobile-webkit.spec.ts (WebKit). Invented people only.
 */

export type Rec = Record<string, unknown>;
export const TREE = '6a1d2c3e-4b5f-4a6b-8c7d-9e0f1a2b3c4d';
const NAME = 'Pálenští ze Mlýnků';
const T = Date.parse('2026-12-26T12:00:00Z');
/** The person maybe the same and the change of the bridge's own sample. */
export const SAME = '5d94b0e6a1c7';
export const CHANGE = 'c3e18a5f7d02';
export const FEATURES = ['waiting.groups', 'waiting.sentDay', 'task.handover', 'task.handover.many', 'task.handover.review', 'task.handover.device'];
/** A picture for every scan of the file. */
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const enc = new TextEncoder();
/** A file of the handover as big as `mb` blocks and a half: what is inside says what it is. */
export function handoverZip(kind: 'strom-task-result' | 'strom-task-pack', mb = 0): Buffer {
    const pad = new Uint8Array(mb ? mb * 1024 * 1024 + 512 * 1024 : 16);
    for (let i = 0, x = 7; i < pad.length; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; pad[i] = x >> 16; }
    return Buffer.from(buildZip([
        { path: 'README.txt', data: enc.encode('Strom') },
        { path: 'strom-task.json', data: enc.encode(JSON.stringify({ kind, format: 1, minFormat: 1, needs: [] })) },
        { path: 'scans/1.bin', data: pad },
    ], new Date('2026-12-24T10:00:00')));
}

export interface PhoneHandover { gw: FakeGateway; h: HandoverFake }

export async function startPhoneHandover(page: Page, o: { features?: string[]; fake?: (h: HandoverFake) => void } = {}): Promise<PhoneHandover> {
    const samples = JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8')) as Rec & { status: Rec };
    const h = handoverFake(samples);
    h.status = { ...(structuredClone(samples.status.handover) as Rec), jobs: [] };
    h.samples.undoPreview = { ...h.samples.undoPreview as Rec, can: true, reasonCode: undefined, blocked: [] };
    o.fake?.(h);
    const gw = await startDeviceGateway();
    gw.trees = [{ id: TREE, name: NAME, archive: false }];
    gw.computer = { name: '127.0.0.1', label: 'Pracovna' };
    gw.agent = { bridge: true };
    gw.features = o.features ?? FEATURES;
    gw.waiting = structuredClone(samples.status.waiting) as typeof gw.waiting;
    gw.handover = h.status;
    gw.glance = () => fakeGlance({ id: TREE, name: NAME }, { people: { P0001: { name: 'Josef Pálenský', span: '1840–1901' } } });
    gw.onTunnel = r => {
        const [path, query] = r.p.split('?');
        const scan = /^handover\/files\/([^/]+)\/scan\//.exec(path!);
        if (scan && h.files[scan[1]!]) return { s: 200, h: { 'Content-Type': 'image/png' }, body: new Uint8Array(DOT) };
        const said = answerHandover(h, { method: r.m, path: path!, query: new URLSearchParams(query ?? ''), body: typeof r.b === 'string' ? JSON.parse(r.b) : r.b, sealed: true });
        return said ? { s: said.status || 503, body: said.body } : undefined;
    };
    // The whole of a file: the same as `PUT handover/files/<sha>` on the computer.
    gw.onMedia = m => {
        const said = answerHandover(h, { method: 'PUT', path: `handover/files/${m.sha}`, body: {}, sealed: true });
        return said ? { s: said.status, body: said.body } : undefined;
    };
    await page.clock.setFixedTime(T);
    gw.clockOffsetMs = T - Date.now();
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await page.addInitScript(() => {
        try {
            localStorage.setItem('strom-tour-offered', '1');
            localStorage.setItem('strom-device-home-line', 'hidden');
        } catch { /* none */ }
    });
    return { gw, h };
}

export async function paired(page: Page, gw: FakeGateway): Promise<void> {
    await page.goto(gw.pairCode().url);
    await expect(page.locator('#device-boot')).toHaveCount(0, { timeout: 20000 });
    await expect(page.locator('#phone-research')).toBeVisible({ timeout: 15000 });
}

export const row = (page: Page, id: string): Locator => page.locator(`#phone-research .phone-wait[data-id="${id}"]`);
export const dialog = (page: Page): Locator => page.locator('#handover-accept-modal');
export const openDialog = (page: Page): Locator => page.locator('#handover-in-modal');
export const sentTo = (h: HandoverFake, route: string): Rec[] => h.asked.filter(a => a.route === route).map(a => a.body as Rec);
export const reviewStarts = (h: HandoverFake): number => h.asked.filter(a => /^POST handover\/files\/[^/]+\/review$/.test(a.route)).length;

/** "Accept the result…" of the task's row and its file. */
export async function pickResult(page: Page, buffer: Buffer, name = 'T0042 result.zip', from: Locator = row(page, 'T0042').locator('button[data-do="accept"]')): Promise<void> {
    const chooser = page.waitForEvent('filechooser');
    await from.click();
    await (await chooser).setFiles({ name, mimeType: 'application/zip', buffer });
}

/** Nothing runs over the screen, in the page or in an open dialog. */
export async function fits(page: Page): Promise<void> {
    expect(await page.evaluate(() => {
        const out: string[] = [];
        if (document.documentElement.scrollWidth > innerWidth) out.push('page');
        for (const m of document.querySelectorAll<HTMLElement>('.modal-overlay.active .modal')) {
            const box = m.getBoundingClientRect();
            if (!box.width) continue;
            if (m.scrollWidth > m.clientWidth + 1) out.push(`${m.parentElement?.id} scrolls`);
            for (const x of m.querySelectorAll<HTMLElement>('button, p, h2, h3, li, label')) {
                const r = x.getBoundingClientRect();
                if (r.width && (r.right > box.right + 1 || r.left < box.left - 1)) out.push(`${x.id || x.className}: ${x.textContent?.slice(0, 30)}`);
            }
        }
        return out;
    })).toEqual([]);
}

export async function snap(page: Page, name: string): Promise<void> {
    const dir = process.env.HANDOVER_SNAPS;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `${name}.png`) });
}

/** The main way: the file from the phone, the overview, the agent asked for, what is written, and back. */
export async function acceptOnPhone(page: Page, { gw, h }: PhoneHandover): Promise<void> {
    await paired(page, gw);
    const file = handoverZip('strom-task-result', 2);
    await pickResult(page, file);
    await expect(page.getByRole('dialog', { name: 'Accept the result' })).toBeVisible();
    await expect(dialog(page)).toBeVisible({ timeout: 20000 });
    // By blocks, for the handovers and nothing else.
    expect(gw.media).toHaveLength(1);
    expect(gw.media[0]!.sha).toBe(sha256Hex(new Uint8Array(file)));
    expect(gw.media[0]!.bytes.length).toBe(file.length);
    expect(Object.fromEntries(Object.entries(gw.media[0]!.meta).map(([k, v]) => [k.toLowerCase(), v]))['x-strom-for']).toBe('handover');
    await fits(page);

    // The scans of the file come through the tunnel, also opened whole.
    const scan = page.locator(`#handover-scan-change-${CHANGE}`);
    await expect.poll(() => scan.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);

    // The agent only after a yes: it runs on the computer and its subscription pays.
    await expect(page.locator('#handover-review-say')).toContainText('the computer with the research');
    await page.locator('#handover-review-go').click();
    const ask = page.getByRole('dialog', { name: 'Let the agent review the result?' });
    await expect(ask).toContainText('use its subscription');
    expect(reviewStarts(h)).toBe(0);
    await fits(page);
    await ask.getByRole('button', { name: 'Not now' }).click();
    await expect(ask).toBeHidden();
    await expect(page.locator('#handover-review-go')).toBeFocused();
    expect(reviewStarts(h)).toBe(0);
    await page.locator('#handover-review-go').click();
    await ask.getByRole('button', { name: 'Review' }).click();
    await expect(page.locator('#handover-review')).toHaveAttribute('data-state', 'done', { timeout: 20000 });
    expect(reviewStarts(h)).toBe(1);

    await page.locator('#handover-accept-do').click();
    await expect(dialog(page).getByRole('heading', { name: 'Result accepted' })).toBeVisible();
    expect(sentTo(h, 'POST device/handover/accept')).toHaveLength(1);
    await fits(page);
    await page.locator('#handover-accept-undo').click();
    await expect(page.locator('#handover-undo-do')).toBeVisible();
    await fits(page);
    await page.locator('#handover-undo-do').click();
    await expect(page.locator('#handover-undo-modal')).toHaveCount(0);
    expect(sentTo(h, 'POST device/handover/undo')).toHaveLength(1);
}
