import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, openResearchMenu, pairHere, poll, dropFile, HERE_CODE, UUID, type FakeBridge } from './research-bridge.js';
import { handoverFake, type HandoverFake } from '../src/__tests__/helpers/handover-fake';
import { buildZip } from '../src/zip';

/**
 * A task from another person or computer (spec 201 A2): its file thrown in or picked, the new small research, what is
 * next there, and its result given back. Against the fake bridge; every write goes sealed through the pairing.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec & { features: string[] } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const HANDOVER = ['task.handover', 'task.handover.device'];
const NEW_ID = 'b7c2d9e0-4f11-4a7e-8c55-2f9d1e6a7b30';
const BATCH = {
    sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, batch: { files: 5000, bytes: 20 * 1024 ** 3, zip: true }, estimate: { filesPerTask: 25, perTask: 1, currency: 'USD', basis: 'typical' } },
};

const enc = new TextEncoder();
const zipOf = (files: Record<string, string>): number[] => [...buildZip(Object.entries(files).map(([path, data]) => ({ path, data: enc.encode(data) })), new Date('2026-12-24T10:00:00'))];
const pack = (kind: string): number[] => zipOf({ 'README.txt': 'Strom', 'strom-task.json': JSON.stringify({ kind, format: 1, minFormat: 1, needs: [] }) });
const TASK = pack('strom-task-pack');

async function dropBytes(page: Page, name: string, bytes: number[], at = '#tree-container'): Promise<void> {
    const dataTransfer = await page.evaluateHandle(({ name, bytes }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/zip' }));
        return dt;
    }, { name, bytes });
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent(at, type, { dataTransfer });
}

interface Setup { can?: boolean; paired?: boolean; batch?: boolean; fake?: (h: HandoverFake) => void; bridge?: Partial<FakeBridge> }

async function setup(page: Page, o: Setup = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const h = handoverFake(samples(), { fileAs: 'task' });
    h.status = { handed: [], jobs: [] };
    o.fake?.(h);
    const b = await fakeBridge(page, {
        features: ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', ...(o.can === false ? [] : HANDOVER)],
        links: ['send', 'open', 'live', 'app', 'setup', 'work', 'task'], handover: h, ...(o.batch ? { accepts: BATCH } : {}), ...o.bridge,
    });
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    if (o.paired !== false) await pairHere(page);
    return b;
}

const dialog = (page: Page): Locator => page.locator('#handover-in-modal');
const links = (page: Page): Promise<string[]> => page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links);
const asked = (b: FakeBridge, route: string): Rec[] => b.handover!.asked.filter(a => a.route === route).map(a => a.body as Rec);

test.describe('Opening a task from another research', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('a dropped file: what is in it, the new research, the way there', async ({ page }) => {
        const b = await setup(page);
        await dropBytes(page, 'T0042 Josef Vzorný.zip', TASK);
        await expect(dialog(page).locator('.handover-quote')).toHaveText('“Křest má být ve Lhotce kolem roku 1843.”');
        await expect(dialog(page)).toContainText('from: Vzorní · handed over');
        await expect(dialog(page)).toContainText('Archive permissions do not travel.');
        await expect(dialog(page).locator('.handover-stats')).toContainText('6');
        expect(asked(b, 'POST device/handover/open')).toHaveLength(0);
        await page.locator('#handover-in-do').click();
        await expect(dialog(page)).toContainText('The new research is ready: T0042 Josef Vzorný.');
        const sent = asked(b, 'POST device/handover/open');
        expect(sent).toHaveLength(1);
        expect(sent[0]!.file).toMatch(/^[0-9a-f]{64}$/);
        await page.locator('#handover-in-go').click();
        await expect.poll(() => links(page)).toEqual([expect.stringContaining(`live?tree=${NEW_ID}`)]);
        expect(await page.evaluate(() => JSON.parse(localStorage.getItem('strom-handover-go')!).id)).toBe(NEW_ID);
    });

    test('the same file again: no second research, the way to the first', async ({ page }) => {
        const b = await setup(page);
        await dropBytes(page, 'T0042.zip', TASK);
        await page.locator('#handover-in-do').click();
        await expect(dialog(page)).toContainText('The new research is ready');
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        for (const id of Object.keys(b.handover!.files)) (b.handover!.files[id] as Rec).opened = { id: UUID, name: 'Josef Vzorný' };
        await dropBytes(page, 'copy.zip', TASK);
        await expect(dialog(page)).toContainText('The task is open here already, as the research Josef Vzorný. No second one is made.');
        expect(asked(b, 'POST device/handover/open')).toHaveLength(1);
        // Its tree is here: followed, at its overview.
        await page.locator('#handover-in-go').click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('#research-overview')).toBeVisible({ timeout: 15_000 });
        expect(await page.evaluate(() => localStorage.getItem('strom-handover-go'))).toBeNull();
    });

    test('a damaged file, a result, a gift, another zip: one sentence, nothing sent', async ({ page }) => {
        const b = await setup(page);
        const cases: [number[], string][] = [
            [TASK.slice(0, TASK.length - 12), 'The file is damaged or did not arrive whole.'],
            [pack('strom-task-result'), 'The file is a result of a task handed over. Accepting a result is not available here yet.'],
            [pack('strom-task-letter'), 'The file is from a newer version of Strom Research.'],
            [zipOf({ 'Začít zde.html': '<html>', 'rodokmen.json': '{}' }), 'The file is a family tree as a gift.'],
            [zipOf({ 'fotky/a.jpg': 'x' }), 'The file is not a task from Strom Research.'],
        ];
        for (const [bytes, text] of cases) {
            await dropBytes(page, 'soubor.zip', bytes);
            await expect(dialog(page)).toContainText(text);
            await expect(dialog(page).locator('h2')).toHaveText('The file cannot be opened here');
            await page.keyboard.press('Escape');
            await expect(dialog(page)).toHaveCount(0);
        }
        expect(b.handover!.asked).toHaveLength(0);
    });

    test('"Open a file…" of the Research menu answers any file', async ({ page }) => {
        await setup(page);
        await openResearchMenu(page, { expandMore: true });
        await expect(page.locator('#research-item-open-file')).toContainText('A task from another person or computer');
        const pick = page.waitForEvent('filechooser');
        await page.locator('#research-item-open-file').click();
        await (await pick).setFiles({ name: 'x.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip') });
        await expect(dialog(page)).toContainText('The file is not a task from Strom Research.');
    });

    test('.json, GEDCOM and a zip of materials go where they went', async ({ page }) => {
        const b = await setup(page, { batch: true });
        await dropBytes(page, 'krabice.zip', zipOf({ 'a.jpg': 'x' }));
        await expect(page.locator('#batch-modal')).toContainText('krabice.zip');
        await expect(dialog(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.locator('.modal-overlay.active').filter({ hasText: 'Close without sending?' }).getByRole('button', { name: 'Close', exact: true }).click();
        await expect(page.locator('.modal-overlay.active')).toHaveCount(0);
        // Another dialog open: a task waits for it, said over it.
        await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
        await dropBytes(page, 'ukol.zip', TASK, '#tree-manager-modal h2');
        await expect(page.locator('.toast').filter({ hasText: 'needs finishing first; then the file opens.' }).first()).toBeVisible();
        await page.locator('.toast button', { hasText: 'Open now' }).first().click();
        await expect(dialog(page).locator('#handover-in-do')).toBeVisible();
        await page.keyboard.press('Escape');
        await dropFile(page, 'jiny.ged', '0 HEAD\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Karel /Ukázkový/\n0 TRLR');
        await expect(page.locator('.modal-overlay.active')).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(b.handover!.done).toHaveLength(0);
    });

    test('a research without the handover: an ordinary zip as today, a task says what it needs', async ({ page }) => {
        await setup(page, { can: false });
        await openResearchMenu(page, { expandMore: true });
        await expect(page.locator('#research-item-open-file')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await dropBytes(page, 'fotky.zip', zipOf({ 'a.jpg': 'x' }));
        await expect(page.locator('.toast').filter({ hasText: 'GEDCOM' }).first()).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        await dropBytes(page, 'ukol.zip', TASK);
        await expect(dialog(page)).toContainText('It works after updating Strom Research to 1.47.0 or newer.');
        await expect(page.locator('#handover-in-update')).toBeVisible();
    });

    test('the research not running: opened from here, then the same file again', async ({ page }) => {
        const b = await setup(page);
        b.down = true;
        await poll(page);
        await dropBytes(page, 'ukol.zip', TASK);
        await expect(dialog(page)).toContainText('Strom Research opens it and is not running now.', { timeout: 15_000 });
        await expect(page.locator('#handover-in-run .research-open-mark')).toBeVisible();
        await page.locator('#handover-in-run').click();
        expect((await links(page))[0]).toContain(`open?tree=${UUID}`);
        b.down = false;
        await page.locator('#handover-in-retry').click();
        await expect(page.locator('#handover-in-do')).toBeVisible();
    });

    test('no research on this computer: what is needed and the guide', async ({ page }) => {
        await openResearch(page, { bridge: false });
        await page.evaluate(() => {
            for (const t of window.Strom.TreeManager.getVisibleTrees()) window.Strom.TreeManager.patchResearchLink(t.id, { id: '' } as never);
        });
        await dropBytes(page, 'ukol.zip', TASK);
        await expect(dialog(page)).toContainText('It opens in Strom Research, which is not on this computer.');
        await expect(page.locator('#handover-in-guide')).toHaveAttribute('href', 'https://stromapp.info/research/help/');
    });

    test('the connection lost while opening: the same request again, one research', async ({ page }) => {
        const b = await setup(page);
        await dropBytes(page, 'ukol.zip', TASK);
        await expect(page.locator('#handover-in-do')).toBeVisible();
        b.down = true;
        await page.locator('#handover-in-do').click();
        await expect(dialog(page)).toContainText('a second one is never made', { timeout: 20_000 });
        await expect(dialog(page)).not.toContainText('No research was made.');
        b.down = false;
        await page.locator('#handover-in-retry').click();
        await page.locator('#handover-in-do').click();
        await expect(dialog(page)).toContainText('The new research is ready');
        expect(b.handover!.done).toHaveLength(1);
    });

    test('not paired: paired first, the choice stays', async ({ page }) => {
        const b = await setup(page, { paired: false });
        await dropBytes(page, 'ukol.zip', TASK);
        await page.locator('#handover-in-do').click();
        await expect(page.locator('#prompt-input')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-in-note')).toHaveText('Handing over needs this app paired with the research.');
        await expect(page.locator('#handover-in-do')).toBeEnabled();
        expect(b.handover!.done).toHaveLength(0);
        await page.locator('#handover-in-do').click();
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.keyboard.press('Enter');
        await expect(dialog(page)).toContainText('The new research is ready', { timeout: 15_000 });
    });
});
