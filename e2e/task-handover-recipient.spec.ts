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
        features: ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', ...(o.can === false ? [] : HANDOVER)],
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
        await expect(dialog(page).locator('.handover-quote')).toHaveText('Najít křest osoby Josef Vzorný');
        await expect(dialog(page).locator('.handover-file-words')).toHaveText('“Křest má být ve Lhotce kolem roku 1843.”');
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

    test('a damaged file, a gift, another zip: one sentence, nothing sent', async ({ page }) => {
        const b = await setup(page);
        const cases: [number[], string][] = [
            [TASK.slice(0, TASK.length - 12), 'The file is damaged or did not arrive whole.'],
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
        await expect(page.locator('#research-item-open-file')).toContainText('A task or its result from another person or computer');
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
        // Without starting it first: its terminal takes the file, by a link or by hand (this research names no such link).
        await expect(page.locator('#handover-in-terminal .research-open-mark')).toBeVisible();
        await expect(page.locator('#handover-in-by-hand')).toContainText('strom unpack');
        await page.locator('#handover-in-terminal').click();
        await expect.poll(() => links(page)).toContain('strom-research://handover?do=open');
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
        await expect(page.locator('#handover-in-by-hand')).toHaveText('If Strom Research is on this computer already: strom unpack');
        await expect(page.locator('#handover-in-terminal')).toBeVisible();
    });

    test('the research not running that knows the link: no way by hand; a result has neither', async ({ page }) => {
        const b = await setup(page, { bridge: { links: ['send', 'open', 'live', 'app', 'handover'] } });
        b.down = true;
        await poll(page);
        await dropBytes(page, 'ukol.zip', TASK);
        await expect(page.locator('#handover-in-terminal')).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('#handover-in-by-hand')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await dropBytes(page, 'vysledek.zip', pack('strom-task-result'));
        await expect(page.locator('#handover-in-retry')).toBeVisible({ timeout: 15_000 });
        await expect(page.locator('#handover-in-terminal')).toHaveCount(0);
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

interface From { archives?: number; started?: boolean; working?: boolean; returned?: { n: number; at: string; finished?: boolean }; changedSince?: boolean; name?: string; what?: string }
const FROM_TASK = 'Najít křest osoby Josef Vzorný';
/** The followed research was made of somebody's task. */
const asRecipient = (o: From = {}) => (h: HandoverFake): void => {
    h.status = {
        handed: [], jobs: [],
        from: {
            name: o.name ?? 'Vzorní', since: '2026-12-24', task: { id: 'T0042', what: o.what ?? FROM_TASK }, archives: o.archives ?? 2, started: o.started ?? true,
            working: o.working ?? false, found: { sources: 0, facts: 0, searches: 0 }, ...(o.returned ? { returned: o.returned } : {}), changedSince: o.changedSince ?? false,
        },
    };
};
const section = (page: Page): Locator => page.locator('#ov-sec-task-from');
const back = (page: Page): Locator => page.locator('#handover-return-modal');
async function overview(page: Page): Promise<void> {
    await page.evaluate(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded', queue: 'expanded' } })));
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(section(page)).toBeVisible();
}
const QUEUED = { statusExtra: { queueMore: 0, queue: [{ id: 'T0042', text: 'Najít křest', state: 'next', pos: 1 }, { id: 'T0043', text: 'Vlastní úkol', state: 'next', pos: 2 }] } } as unknown as Partial<FakeBridge>;

test.describe('What is next, and returning the result', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('the overview says what is next: archives, the agent, its work, the result', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient({ archives: 0, started: false }) });
        await overview(page);
        await expect(section(page)).toContainText('T0042 ' + FROM_TASK);
        await expect(section(page).locator('[data-action="handover-archives"] .research-open-mark')).toBeVisible();
        await expect(section(page).locator('[data-action="handover-return"]')).toHaveCount(0);
        await section(page).locator('[data-action="handover-archives"]').click();
        await expect.poll(() => links(page)).toEqual([expect.stringContaining(`setup?tree=${UUID}`)]);
        asRecipient({ archives: 2, started: false })(b.handover!);
        await poll(page);
        await expect(section(page).locator('[data-action="handover-run"]')).toContainText('Process now');
        await section(page).locator('[data-action="handover-run"]').click();
        await expect(page.locator('.modal-overlay.active')).toContainText('1 task');
        await page.keyboard.press('Escape');
        await expect(section(page).locator('[data-action="handover-return"]')).toHaveClass(/secondary/);
        asRecipient({ working: true })(b.handover!);
        await poll(page);
        const ret = section(page).locator('[data-action="handover-return"]');
        await expect(ret).toHaveAttribute('aria-disabled', 'true');
        await expect(section(page).locator('#handover-from-why')).toContainText('once the agent is done');
        await ret.dispatchEvent('click');
        await expect(back(page)).toHaveCount(0);
        asRecipient({ returned: { n: 1, at: '2026-12-26T18:04:00Z' } })(b.handover!);
        await poll(page);
        await expect(section(page)).toContainText('Result 1');
        await expect(ret).toHaveClass(/secondary/);
        // Another research (its own tasks only): no section.
        b.handover!.status = { handed: [], jobs: [] };
        await poll(page);
        await expect(section(page)).toHaveCount(0);
    });

    test('the queue says from whom the task is', async ({ page }) => {
        await setup(page, { fake: asRecipient(), bridge: QUEUED });
        await overview(page);
        await expect(page.locator('#research-overview .live-queue-from')).toHaveCount(1);
        await expect(page.locator('#research-overview .live-queue-from')).toHaveText('· from: Vzorní');
    });

    test('a task done: what the result brings, its file, the text with the name from the file only', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient({ returned: { n: 1, at: '2026-12-26T18:04:00Z' }, changedSince: true }) });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(back(page).locator('.handover-returns')).toContainText('Matrika narozených Lhotka');
        // The whole file is said: what else is in it, somebody who may be living, the agent's words.
        await expect(back(page).locator('.handover-returns')).toContainText('and other records: 1');
        await expect(back(page)).toContainText('The file holds the whole result, with result 1 in it: 10 records.');
        await expect(page.locator('#handover-return-living')).toHaveClass(/is-warn/);
        await expect(back(page).locator('.handover-return-summary')).toContainText('Kniha křtů projita celá');
        await expect(page.locator('#handover-return-done')).toHaveAttribute('aria-checked', 'true');
        await page.locator('#handover-return-do').click();
        await expect(back(page).locator('.handover-file-name')).toHaveText('T0042 Josef Vzorný 2026-12-27.zip');
        const letter = await page.locator('#handover-return-letter').inputValue();
        expect(letter).toContain(FROM_TASK);
        expect(letter).not.toContain('Matrika');
        expect(asked(b, 'POST device/handover/return')[0]).toMatchObject({ tasks: [{ id: 'T0042', done: true }], state: (samples().returnPreview as Rec).state });
        await page.locator('#handover-return-reveal').click();
        await expect.poll(() => asked(b, 'POST device/handover/reveal').map(x => x.result)).toEqual(['5a7e11c2-63b9-4d0e-a5f8-17c4e29b6d30']);
        await page.keyboard.press('Escape');
        await expect(back(page)).toHaveCount(0);
    });

    test('a task not done: what is left is needed and goes with it; closed, the end is said below', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient() });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await page.locator('#handover-return-done').press('ArrowRight');
        await expect(page.locator('#handover-return-unfinished')).toBeFocused();
        await expect(page.locator('#handover-return-do')).toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-return-left').fill('Chybí matrika oddaných.');
        await expect(page.locator('#handover-return-do')).not.toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-return-do').click();
        await expect(back(page).locator('.handover-running')).toBeVisible();
        await page.locator('#handover-return-close').click();
        await expect(page.locator('.toast').filter({ hasText: 'The file with result 2 is ready.' })).toBeVisible({ timeout: 15_000 });
        expect(asked(b, 'POST device/handover/return')[0]!.tasks).toEqual([{ id: 'T0042', done: false, left: 'Chybí matrika oddaných.' }]);
    });

    test('the research changed after the preview: no file, what would go now is shown, the choice stays, then it goes', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient() });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await page.locator('#handover-return-unfinished').click();
        await page.locator('#handover-return-left').fill('Zbývá Lhota.');
        const now = b.handover!.samples.returnPreview as Rec;
        Object.assign(now, { state: '7'.repeat(64), living: 0, sincePrev: { sources: 3 } });
        await page.locator('#handover-return-do').click();
        await expect(back(page)).toContainText('The research changed meanwhile, no file was made.');
        await expect(back(page).locator('.handover-returns')).toContainText('3 sources');
        await expect(page.locator('#handover-return-living')).not.toHaveClass(/is-warn/);
        await expect(page.locator('#handover-return-left')).toHaveValue('Zbývá Lhota.');
        expect(b.handover!.done).toHaveLength(0);
        await page.locator('#handover-return-do').click();
        await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
        expect(b.handover!.done.map(d => d.body.state)).toEqual(['7'.repeat(64)]);
    });

    test('a busy research: its preview is asked once more by itself, still busy only then it is said', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient() });
        await overview(page);
        const h = b.handover!;
        const reads = () => h.asked.filter(a => a.route === 'GET handover/return/preview').length;
        const busy = { status: 503, body: { error: 'busy', code: 'research.busy', retry: 1 } };
        h.replies['GET handover/return/preview'] = busy;
        await section(page).locator('[data-action="handover-return"]').click();
        await expect.poll(reads).toBe(1);
        await expect(back(page).locator('#handover-return-lead .busy-spin')).toBeVisible();
        delete h.replies['GET handover/return/preview'];
        await expect(page.locator('#handover-return-unfinished')).toBeVisible();
        expect(reads()).toBe(2);
        await page.locator('[data-dismiss]').and(back(page).locator('*')).first().click();
        // Busy both times: said, with the way to try again; nothing more is asked.
        h.replies['GET handover/return/preview'] = busy;
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(page.locator('#handover-return-reread')).toBeVisible();
        await page.waitForTimeout(1500);
        expect(reads()).toBe(4);
    });

    test('a result returned unfinished is said so; another one after it says what is next', async ({ page }) => {
        const returned = { n: 1, at: '2026-12-26T18:04:00Z', finished: false };
        const b = await setup(page, { fake: asRecipient({ returned }) });
        await overview(page);
        await expect(section(page)).toContainText('Result 1 was returned unfinished');
        asRecipient({ returned, changedSince: true })(b.handover!);
        await poll(page);
        await expect(section(page).locator('.handover-quiet').filter({ hasText: 'Result 1 was returned unfinished' })).toBeVisible();
        asRecipient({ returned: { ...returned, finished: true } })(b.handover!);
        await poll(page);
        await expect(section(page)).not.toContainText('unfinished');
    });

    test('nothing added since: no result until how the task stands is changed; nothing at all: the reason', async ({ page }) => {
        const nothing = { ...(samples().returnPreview as Rec), nothing: true, sincePrev: { sources: 0 }, examples: [], stays: [] };
        const b = await setup(page, { fake: h => {
            asRecipient({ returned: { n: 1, at: '2026-12-26T18:04:00Z' } })(h);
            h.replies['GET handover/return/preview'] = { status: 200, body: nothing };
        } });
        await overview(page);
        const open = section(page).locator('[data-action="handover-return"]');
        await open.click();
        await expect(page.locator('#handover-return-note')).toHaveText('Nothing was added since result 1.');
        await expect(page.locator('#handover-return-do')).toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-return-unfinished').click();
        await page.locator('#handover-return-left').fill('Zbývá Lhota.');
        await expect(page.locator('#handover-return-do')).not.toHaveAttribute('aria-disabled', 'true');
        await page.keyboard.press('Escape');
        b.handover!.replies['GET handover/return/preview'] = { status: 200, body: { ...nothing, can: false, error: 'handover.nothing', code: 'handover.nothing' } };
        await open.click();
        await expect(page.locator('#handover-return-lead')).toHaveText('There is nothing to return yet.');
        await expect(page.locator('#handover-return-do')).toHaveAttribute('aria-disabled', 'true');
        expect(b.handover!.done).toHaveLength(0);
    });

    test('the connection lost while returning: the same request again, one result', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient() });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(page.locator('#handover-return-done')).toBeVisible();
        b.down = true;
        await page.locator('#handover-return-do').click();
        await expect(back(page)).toContainText('The research stopped answering.', { timeout: 20_000 });
        await expect(back(page)).not.toContainText('No file was made');
        b.down = false;
        await expect(back(page)).toContainText('No file was made; it can be tried again', { timeout: 20_000 });
        await page.locator('#handover-return-retry').click();
        await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
        expect(b.handover!.done.filter(d => d.action === 'return')).toHaveLength(1);
    });

    test('no answer to returning, though the file is being made: found by itself, one result', async ({ page }) => {
        const b = await setup(page, { fake: asRecipient() });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(page.locator('#handover-return-done')).toBeVisible();
        b.handover!.lost.push({ route: 'POST device/handover/return', done: true });
        await page.locator('#handover-return-do').click();
        await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 25_000 });
        expect(asked(b, 'POST device/handover/return')).toHaveLength(1);
    });

    test('not paired: paired first, what is written stays', async ({ page }) => {
        const b = await setup(page, { paired: false, fake: asRecipient() });
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await page.locator('#handover-return-unfinished').click();
        await page.locator('#handover-return-left').fill('Zbývá Lhota.');
        await page.locator('#handover-return-do').click();
        await expect(page.locator('#prompt-input')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-return-note')).toHaveText('Handing over needs this app paired with the research.');
        await expect(page.locator('#handover-return-left')).toHaveValue('Zbývá Lhota.');
        expect(b.handover!.done).toHaveLength(0);
        await page.locator('#handover-return-do').click();
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.keyboard.press('Enter');
        await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
    });
});
