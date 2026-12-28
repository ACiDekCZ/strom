import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, type FakeBridge } from './research-bridge.js';
import { handoverFake, type HandoverFake, type HandoverWay } from '../src/__tests__/helpers/handover-fake';
import { buildZip } from '../src/zip';

/**
 * The agent decides a result (spec 201 §2.11): a person opens the file, the research writes what is certain as one
 * change, the rest waits. Against the fake bridge, sealed through the pairing. The app never sends the proposals.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec => JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const CHANGE = 'c3e18a5f7d02';
const SAME = '5d94b0e6a1c7';
const NEW = '92d7e5b013ac';

const enc = new TextEncoder();
const RESULT_FILE = [...buildZip([
    { path: 'README.txt', data: enc.encode('Strom') },
    { path: 'strom-task.json', data: enc.encode(JSON.stringify({ kind: 'strom-task-result', format: 1, minFormat: 1, needs: [] })) },
], new Date('2026-12-24T10:00:00'))];

async function dropResult(page: Page): Promise<void> {
    const dataTransfer = await page.evaluateHandle((bytes) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], 'T0042 result.zip', { type: 'application/zip' }));
        return dt;
    }, RESULT_FILE);
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}

const FEATURES = ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', 'task.handover', 'task.handover.many', 'task.handover.device', 'task.handover.review', 'task.handover.decide'];

async function setup(page: Page, fake?: (h: HandoverFake, plan: Rec) => void, features = FEATURES, bridge: Partial<FakeBridge> = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const h = handoverFake(samples());
    h.status = { handed: [], jobs: [], decide: { own: 'agent', other: 'agent' } };
    fake?.(h, h.samples.plan as Rec);
    const b = await fakeBridge(page, { features, links: ['send', 'open', 'live', 'app', 'setup', 'work', 'task'], handover: h, ...bridge });
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    await pairHere(page);
    return b;
}

const dialog = (page: Page): Locator => page.locator('#handover-accept-modal');
const lead = (page: Page): Locator => page.locator('#handover-accept-lead');
const row = (page: Page): Locator => page.locator('#handover-review');
const write = (page: Page): Locator => page.locator('#handover-accept-do');
const asked = (b: FakeBridge, route: string): Rec[] => b.handover!.asked.filter(a => a.route === route).map(a => a.body as Rec);
const accepts = (b: FakeBridge): Rec[] => asked(b, 'POST device/handover/accept');
const starts = (b: FakeBridge): number => accepts(b).filter(a => a.auto === true).length;
/** Every accept but the one that starts the agent. */
const byHand = (b: FakeBridge): Rec[] => accepts(b).filter(a => a.auto !== true);
const setting = (own: string, other: string) => (h: HandoverFake): void => { h.status = { ...h.status, decide: { own, other } }; };
const proposals = (h: HandoverFake): Rec[] => (h.samples.review as Rec).proposals as Rec[];
/** The agent is sure the two are one. */
const sure = (h: HandoverFake): void => { Object.assign(proposals(h).find(p => p.key === SAME)!, { choice: 'same', reason: 'Rok i rodiče sedí.' }); };
const fromComputer = (plan: Rec): void => { (plan.result as Rec).from = { name: 'Notebook', kind: 'computer' }; };
/** The write can be undone (the sample says what stands in the way). */
const undoable = (h: HandoverFake): void => { Object.assign(h.samples.undoPreview as Rec, { can: true, reasonCode: undefined, blocked: [] }); };
const toast = (page: Page, text: string | RegExp): Locator => page.locator('.toast').filter({ hasText: text }).first();

test.describe('The agent decides a result', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('of another person: starts by itself, the choices locked, the certain written, the rest saved by a person', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; sure(h); });
        await dropResult(page);
        await expect(lead(page)).toContainText('The agent decides results from another person');
        await expect(row(page)).toHaveAttribute('data-state', 'auto');
        await expect(row(page)).toContainText('nothing of the decisions is written');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeDisabled();
        await expect(page.locator('#handover-same-same')).toBeDisabled();
        await expect(write(page)).toHaveCount(0);
        await expect(page.locator('#handover-accept-note')).toContainText('Nothing was written yet');
        expect(accepts(b)).toEqual([expect.objectContaining({ take: [], auto: true })]);
        b.handover!.reviewHold = false;
        await expect(lead(page)).toContainText('The agent wrote 6 new items and 1 change. 2 items left to decide', { timeout: 20_000 });
        await expect(lead(page)).toContainText('maybe the same person');
        const decided = dialog(page).locator('.handover-decided li');
        await expect(decided).toHaveCount(1);
        await expect(decided).toContainText('decided by the agent');
        await expect(decided).toContainText('taken over');
        await expect(decided).toContainText('Reason: Datum v zápisu je čitelné a souhlasí s křtem.');
        // The agent proposed nothing at it, and no proposal is said.
        await expect(dialog(page)).toContainText('The conflict waits in Awaiting action.');
        // Maybe the same person always waits for a person, filled in with the reason.
        await expect(page.locator('#handover-same-same')).toHaveAttribute('aria-checked', 'true');
        await expect(dialog(page)).toContainText('waits for a person');
        await expect(dialog(page)).toContainText('Reason: Rok i rodiče sedí.');
        await expect(page.locator(`#handover-new-take-${NEW}`)).not.toBeChecked();
        expect(byHand(b)).toHaveLength(0);
        await page.locator('#handover-same-other').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ take: [], same: { [SAME]: 'other' }, skip: [NEW] })]);
        expect(starts(b)).toBe(1);
    });

    test('a record left comes with what is saved: said so, no tick at it and never named as left out', async ({ page }) => {
        const b = await setup(page, (h, plan) => {
            sure(h);
            (plan.new as Rec[]).push({ key: 'dddd0000eeee', kind: 'search', title: 'Grundbuch der Herrschaft Lhotka-Dlouhopolsko 1841–1850' });
            proposals(h).push({ key: 'dddd0000eeee', choice: 'skip', match: false, reason: 'Jiný svazek.', valid: true });
        });
        await dropResult(page);
        await expect(lead(page)).toContainText('left to decide', { timeout: 20_000 });
        const along = dialog(page).locator('.handover-along li');
        await expect(along).toHaveCount(1);
        await expect(along).toContainText('Written when the decisions are saved.');
        await expect(page.locator('#handover-new-take-dddd0000eeee')).toHaveCount(0);
        for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: 900 });
            expect(await along.evaluate(li => { const m = li.closest('.modal')!; return Math.max(li.scrollWidth - li.clientWidth, m.scrollWidth - m.clientWidth); }), String(width)).toBeLessThanOrEqual(0);
        }
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)[0]!.skip).toEqual([NEW]);
    });

    test('nothing certain chosen of the rest: it is saved only after a choice', async ({ page }) => {
        await setup(page);
        await dropResult(page);
        await expect(dialog(page)).toContainText('the agent was not sure', { timeout: 20_000 });
        await expect(write(page)).toBeDisabled();
        await page.locator(`#handover-new-take-${NEW}`).check();
        await expect(write(page)).toBeEnabled();
    });

    test('stopped: nothing written, what it managed filled in, by hand from there; not started again', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await expect(row(page)).toContainText('1 of 3 items', { timeout: 20_000 });
        b.handover!.reviewHold = true;
        await page.locator('#handover-review-stop').click();
        await expect(row(page)).toContainText('Review stopped, nothing was written.');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeEnabled();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        await expect(dialog(page).locator('.handover-changes li')).toContainText('proposed by the agent');
        await page.locator('#handover-accept-close').click();
        await dropResult(page);
        await expect(row(page)).toContainText('Review stopped');
        expect(starts(b)).toBe(1);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ take: [CHANGE], review: true })]);
    });

    for (const [name, fake, said] of [
        ['a limit', { reviewFails: { code: 'review.limit', params: { at: new Date('2026-12-27T14:30:00').toISOString() } } }, 'it reached its usage limit, the next try is possible from 2:30'],
        ['an error', { reviewFails: { code: 'review.failed' } }, 'the review did not finish'],
        ['no agent', { noAgent: true }, 'there is none on this computer'],
    ] as const) {
        test(`${name}: said, nothing decided, by hand as before`, async ({ page }) => {
            const b = await setup(page, h => { Object.assign(h, fake); });
            await dropResult(page);
            await expect(row(page)).toContainText(said, { timeout: 20_000 });
            await expect(row(page)).toContainText('Nothing of the decisions was written.');
            await page.waitForTimeout(2500);
            expect(starts(b)).toBe(1);
            await write(page).click();
            await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        });

        test(`one's own computer, ${name}: written as without the agent, and said`, async ({ page }) => {
            const b = await setup(page, (h, plan) => { Object.assign(h, fake); fromComputer(plan); });
            await dropResult(page);
            await expect(toast(page, 'The agent did not review the result from the computer Notebook')).toContainText(said, { timeout: 20_000 });
            await expect(dialog(page)).toHaveCount(0);
            // The research writes it itself; only a start refused at once is followed by the plain request.
            expect(byHand(b)).toHaveLength(name === 'no agent' ? 1 : 0);
        });
    }

    test('a person decides this result after all: said as that, not as a failure', async ({ page }) => {
        const b = await setup(page, h => { h.decideHuman = true; });
        await dropResult(page);
        await expect(row(page)).toContainText('This result is decided by a person.');
        await expect(row(page)).not.toContainText('did not');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(starts(b)).toBe(1);
    });

    test('one\'s own computer, a person decides after all: written as always, no failure said', async ({ page }) => {
        const b = await setup(page, (h, plan) => { h.decideHuman = true; fromComputer(plan); });
        await dropResult(page);
        await expect.poll(() => byHand(b).length).toBe(1);
        await expect(toast(page, 'Notebook')).toBeVisible();
        await expect(toast(page, 'The agent did not review')).toHaveCount(0);
    });

    test('turned back to a person while it looks: said, what it managed stays filled in', async ({ page }) => {
        await setup(page, h => { h.decideOff = true; });
        await dropResult(page);
        await expect(row(page)).toContainText('Deciding by the agent is off, nothing was written.', { timeout: 20_000 });
        await expect(row(page)).not.toContainText('Review stopped');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeEnabled();
    });

    test('the research changed while it looked: the plan of now, the proposals over it', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; h.reviewFails = { code: 'result.moved' }; });
        await dropResult(page);
        await expect(row(page)).toHaveAttribute('data-state', 'auto');
        const plan = b.handover!.samples.plan as Rec;
        plan.base = 'd92f13ea';
        (plan.same as Rec[])[0]!.note = 'changed';
        b.handover!.reviewHold = false;
        await expect(row(page)).toContainText('the research changed meanwhile', { timeout: 20_000 });
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b).slice(-1)[0]).toMatchObject({ base: 'd92f13ea', take: [CHANGE] });
    });

    test('the agent reviews another result just now: said, this one by hand', async ({ page }) => {
        const b = await setup(page, h => { h.reviewOther = 'c'.repeat(64); });
        await dropResult(page);
        await expect(row(page)).toContainText('it is reviewing another result just now');
        await page.waitForTimeout(2500);
        await expect(row(page)).toHaveAttribute('data-state', 'auto-off');
        expect(starts(b)).toBe(1);
    });

    test('one\'s own computer: no overview, how far it is, what was written; undone from there', async ({ page }) => {
        const b = await setup(page, (h, plan) => { h.reviewHold = true; sure(h); undoable(h); fromComputer(plan); });
        await dropResult(page);
        await expect(toast(page, 'The agent is reviewing the result from the computer Notebook')).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(accepts(b)).toEqual([expect.objectContaining({ own: true, auto: true })]);
        b.handover!.reviewHold = false;
        const done = toast(page, 'From the computer Notebook the agent wrote 6 new items and 1 change.');
        await expect(done).toContainText('2 items left to decide in Awaiting action.', { timeout: 20_000 });
        await done.getByRole('button', { name: 'Undo accepting' }).click();
        await page.locator('#handover-undo-do').click();
        // Said; the newer word of the tree in step may stand over it for a while.
        await expect(toast(page, 'Task T0042 is handed over again.')).toBeAttached();
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(1);
        expect(byHand(b)).toHaveLength(0);
        // The same file again: a person confirms it, the agent does not write it by itself a second time.
        await expect(async () => {
            if (!await write(page).isVisible()) await dropResult(page);
            await expect(write(page)).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 15_000 });
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeEnabled();
        expect(accepts(b)).toHaveLength(1);
        expect(starts(b)).toBe(1);
    });

    test('one\'s own computer, stopped: written as without the agent', async ({ page }) => {
        const b = await setup(page, (h, plan) => { h.reviewHold = true; fromComputer(plan); });
        await dropResult(page);
        await toast(page, 'The agent is reviewing').getByRole('button', { name: 'Stop' }).click();
        await expect(toast(page, 'the review was stopped')).toBeVisible({ timeout: 20_000 });
        expect(byHand(b)).toHaveLength(0);
    });

    test('undone from the overview: the whole write of the agent goes back, and it does not write it again by itself', async ({ page }) => {
        const b = await setup(page, undoable);
        await dropResult(page);
        await expect(lead(page)).toContainText('The agent wrote', { timeout: 20_000 });
        await page.locator('#handover-accept-undo').click();
        await page.locator('#handover-undo-do').click();
        await expect(page.locator('#handover-undo-modal')).toHaveCount(0);
        // The write itself, not its notice: of the notices waiting for their turn only the newest shows (toast-slot.ts).
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(1);
        // Attached is enough, for the same reason; the load after it says nothing over it (spec 201 U9).
        await expect(toast(page, 'The acceptance is undone')).toBeAttached({ timeout: 15_000 });
        // No file is taken while the tree loads after the undo.
        await expect(async () => {
            if (!await write(page).isVisible()) await dropResult(page);
            await expect(write(page)).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 15_000 });
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeEnabled();
        expect(starts(b)).toBe(1);
    });

    test('closed while it runs: it goes on, said when written, shown with the rest', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; });
        await dropResult(page);
        await expect(row(page)).toHaveAttribute('data-state', 'auto');
        await page.locator('#handover-accept-close').click();
        b.handover!.reviewHold = false;
        const said = toast(page, 'The agent wrote 6 new items and 1 change.');
        await expect(said).toBeVisible({ timeout: 20_000 });
        await said.getByRole('button', { name: 'Show' }).click();
        await expect(lead(page)).toContainText('2 items left to decide');
        await expect(dialog(page).locator('.handover-decided li')).toHaveCount(1);
        expect(starts(b)).toBe(1);
    });

    test('a file of three tasks: written at once for all of them, the rest at its parts', async ({ page }) => {
        const tasks = ['T0042', 'T0043', 'T0044'].map((id, i) => ({ id, what: `Úkol ${i + 1}`, done: true }));
        const way: HandoverWay = { tasks, results: [{ n: 1, tasks: tasks.map(t => ({ id: t.id, done: true })) }], accepted: [] };
        const keys = tasks.map(t => `cccc0000${t.id.slice(1)}`);
        const b = await setup(page, h => {
            h.way = way;
            (h.samples.review as Rec).proposals = [
                ...keys.map((key, i) => ({ key, choice: (['take', 'skip', 'later'])[i], reason: `Důvod ${i + 1}`, valid: true })), { key: SAME, choice: 'same', reason: 'Rok i rodiče sedí.', valid: true },
            ];
        });
        await dropResult(page);
        await expect(lead(page)).toContainText('did not take over 1 change. 2 items left to decide', { timeout: 30_000 });
        await expect(dialog(page).locator('.handover-decided li')).toHaveCount(2);
        await expect(page.locator(`#handover-take-${keys[2]}`)).not.toBeChecked();
        await expect(page.locator(`#handover-take-${keys[0]}`)).toHaveCount(0);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ take: [], same: { [SAME]: 'same' } })]);
    });

    /** What waits and the Diary after the agent's write, as the research says them. */
    const LEFT = 'W-R-51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63';
    const leftItem = (over: Rec = {}): Rec => ({ ...(samples().asks as Rec[]).find(a => a.kind === 'result-left')!, ...over });
    const diaryEntry = (over: Rec = {}): Rec => {
        const l = samples().log as Rec;
        return { ...l, at: '2026-12-27T09:00:00Z', accept: { ...l.accept as Rec, by: 'agent', written: { new: 6, changes: 1 }, left: 2, ...over } };
    };
    /** Three tasks handed over in one file, one came back. */
    const handedRows = (to = 'Karel Ukázkový'): Rec[] => ['T0042', 'T0043', 'T0044'].map((id, i) => ({
        id, what: `Úkol ${i + 1}`, kind: 'handed', section: 'other', group: { key: 'handed', name: 'Handed over', kind: 'other' }, phase: 'sent', actions: [],
        handed: { to, kind: 'person', since: '2026-12-24', results: 0, remind: false, handover: '3c1f7a90-88d2-4c55-9a0e-6b1d2e4f7a11', group: { tasks: 3, returned: 1 } },
    }));
    const overview = (page: Page): Locator => page.locator('#research-overview');
    const openWaiting = async (page: Page, what: string): Promise<Locator> => {
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const item = overview(page).locator('.research-overview__waiting-item').filter({ hasText: what }).first();
        const detail = item.locator('.handover-detail');
        await expect(async () => {
            // Its band may be folded (what waits for a reply is).
            for (const band of await item.isVisible() ? [] : await overview(page).locator('.research-overview__phase-head[aria-expanded="false"], .research-overview__waiting-group[aria-expanded="false"]').all()) await band.click({ timeout: 1_000 });
            if (!await detail.count()) await item.locator('.research-overview__waiting-row').click({ timeout: 1_000 });
            await expect(detail).toBeVisible({ timeout: 1_000 });
        }).toPass({ timeout: 10_000 });
        return detail;
    };

    test('what is left waits in Awaiting action: opens with only that, saved by a person', async ({ page }) => {
        const b = await setup(page, undefined, FEATURES);
        await dropResult(page);
        await expect(lead(page)).toContainText('2 items left to decide', { timeout: 20_000 });
        await page.locator('#handover-accept-close').click();
        const sha = Object.keys(b.handover!.files)[0]!;
        b.waiting = [leftItem({ file: sha })] as never;
        await poll(page);
        const detail = await openWaiting(page, 'Karel Ukázkový');
        await detail.locator('[data-handover="left"]').click();
        await expect(lead(page)).toContainText('2 items left to decide');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toHaveCount(0);
        await expect(dialog(page).locator('.handover-decided li')).toHaveCount(1);
        expect(starts(b)).toBe(1);
        await page.locator('#handover-same-same').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ same: { [SAME]: 'same' }, skip: [NEW] })]);
    });

    test('one\'s own computer: what is left is decided from Awaiting action', async ({ page }) => {
        const b = await setup(page, (_h, plan) => fromComputer(plan));
        await dropResult(page);
        const done = toast(page, 'From the computer Notebook the agent wrote');
        await expect(done).toBeVisible({ timeout: 20_000 });
        b.waiting = [leftItem({ file: Object.keys(b.handover!.files)[0]!, from: { name: 'Notebook', kind: 'computer' } })] as never;
        await done.getByRole('button', { name: 'Show' }).click();
        await poll(page);
        const detail = await openWaiting(page, 'Notebook');
        await detail.locator('[data-handover="left"]').click();
        await expect(lead(page)).toContainText('2 items left to decide');
        await page.locator('#handover-same-other').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ same: { [SAME]: 'other' } })]);
    });

    test('several tasks in one file: the file handed over says a result decided by the agent with something left', async ({ page }) => {
        await setup(page, undefined, FEATURES, {
            waiting: [...handedRows(), leftItem()] as never,
            log: [diaryEntry({ tasks: ['T0043'], n: 2 })] as never,
        });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const detail = await openWaiting(page, '3 tasks for');
        await expect(detail.locator('.handover-left-row')).toContainText('result 2: decided by the agent, 2 items left to decide');
        await expect(detail.locator('.handover-left-row button')).toBeVisible();
    });

    test('the file handed over says what is left by the tasks of the item, without the Diary', async ({ page }) => {
        await setup(page, undefined, FEATURES, { waiting: [...handedRows(), leftItem({ task: 'T0043', tasks: ['T0043', 'T0044'] })] as never });
        const detail = await openWaiting(page, '3 tasks for');
        await expect(detail.locator('.handover-left-row')).toContainText('result: 2 items left to decide');
        await expect(detail.locator('.handover-left-row button')).toBeVisible();
    });

    test('the Diary: decided by the agent, its reasons on asking, undone there', async ({ page }) => {
        const b = await setup(page, undefined, FEATURES, { log: [diaryEntry()] as never });
        b.handover!.results.set(LEFT.slice(4), {
            result: LEFT.slice(4), state: 'accepted', at: '2026-12-27T09:00:00Z', written: { new: 6, changes: 1 }, left: 2, undo: true,
            decisions: [{ title: 'Narození', choice: 'take', agentChoice: 'take', by: 'agent', reason: '<b>Datum</b> je čitelné.' }],
        });
        await page.evaluate(() => (window.Strom.UI as unknown as { showOverviewDiary(): void }).showOverviewDiary());
        await overview(page).getByText('Other changes', { exact: true }).click();
        const said = overview(page).locator('li[data-head]').filter({ hasText: 'Accepted from: Karel Ukázkový' }).first();
        await expect(said.locator('.handover-by-agent')).toHaveText('decided by the agent');
        const look = said.locator('.handover-diary-look');
        await expect(look).toHaveAttribute('aria-expanded', 'false');
        await look.click();
        await expect(said.locator('.handover-decided li')).toContainText('Reason: <b>Datum</b> je čitelné.');
        await expect(said.locator('.handover-diary-undo')).toBeVisible();
        await look.click();
        await expect(said.locator('.handover-decided')).toHaveCount(0);
    });

    test('a person decides: all as before, for each of the two on its own', async ({ page }) => {
        const b = await setup(page, setting('agent', 'human'));
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        await expect(row(page)).toContainText('Nothing is written without confirming.');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)[0]).not.toHaveProperty('auto');
    });

    test('an older research: nothing of it', async ({ page }) => {
        const b = await setup(page, undefined, FEATURES.filter(f => f !== 'task.handover.decide'));
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        expect(starts(b)).toBe(0);
    });

    test('the setting is one click away', async ({ page }) => {
        await setup(page, h => { h.reviewHold = true; });
        await dropResult(page);
        await page.locator('#handover-auto-setting').click();
        await expect(page.locator('#research-handover-other-agent')).toBeChecked();
        await expect(page.locator('#research-handover-own-agent')).toBeFocused();
    });

    const dir = process.env.HANDOVER_SNAPS;
    for (const lang of dir ? ['de', 'cs'] as const : ['de'] as const) {
        for (const theme of ['light', 'dark'] as const) {
            for (const width of [1440, 1024, 390]) {
                const dress = async (page: Page): Promise<(sel: string, name: string) => Promise<void>> => {
                    await page.setViewportSize({ width, height: 900 });
                    await page.evaluate(([t, l]) => {
                        window.Strom.SettingsManager.setTheme(t as never);
                        window.Strom.UI.setLanguage(l as never);
                    }, [theme, lang]);
                    return async (sel, name) => {
                        const at = page.locator(sel).first();
                        await expect(at).toBeVisible();
                        await expect(at).toHaveCSS('opacity', '1');
                        expect(await at.evaluate(root => [root, ...root.querySelectorAll('.modal, .modal-body, .handover-body, .handover-review, .handover-item, .handover-item-text, .handover-sec, .buttons, .handover-detail, .handover-diary-decided, .research-overview__row, .research-overview__waiting-item')]
                            .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.className)), name).toEqual([]);
                        const box = (await at.boundingBox())!;
                        expect(box.x >= 0 && box.x + box.width <= width + 1, `${name} in the window`).toBe(true);
                        if (dir) await page.screenshot({ path: `${dir}/${name}-${lang}-${width}-${theme}.png` });
                    };
                };
                const NAME = 'Maxmilián Vymyšlený-Pomněnkový';
                const long = (plan: Rec): void => {
                    for (const x of [...plan.changes as Rec[], ...plan.new as Rec[], ...plan.conflicts as Rec[]]) if (x.person) (x.person as Rec).name = NAME;
                    for (const x of plan.same as Rec[]) { (x.tree as Rec).name = NAME; (x.result as Rec).name = NAME; }
                    ((plan.result as Rec).from as Rec).name = NAME;
                };

                test(`${lang}, ${width} px, ${theme}: another person's result, nothing runs over`, async ({ page }) => {
                    const b = await setup(page, (h, plan) => { h.reviewHold = true; sure(h); long(plan); });
                    const fits = await dress(page);
                    await dropResult(page);
                    await expect(row(page)).toHaveAttribute('data-state', 'auto');
                    await fits('#handover-accept-modal', '1-rozhoduje');
                    b.handover!.reviewHold = false;
                    await expect(dialog(page).locator('.handover-decided li')).toHaveCount(1, { timeout: 20_000 });
                    await fits('#handover-accept-modal', '2-zapsano');
                    await dialog(page).locator('.handover-decided li').scrollIntoViewIfNeeded();
                    await fits('#handover-accept-modal', '3-co-rozhodl');
                });

                test(`${lang}, ${width} px, ${theme}: a limit, nothing runs over`, async ({ page }) => {
                    await setup(page, (h, plan) => {
                        long(plan);
                        h.reviewFails = { code: 'review.limit', params: { at: new Date('2026-12-27T14:30:00').toISOString() } };
                    });
                    const fits = await dress(page);
                    await dropResult(page);
                    await expect(row(page)).toHaveAttribute('data-state', 'auto-off', { timeout: 20_000 });
                    await fits('#handover-accept-modal', '4-limit');
                });

                test(`${lang}, ${width} px, ${theme}: one's own computer, nothing runs over`, async ({ page }) => {
                    const b = await setup(page, (h, plan) => {
                        h.reviewHold = true;
                        (plan.result as Rec).from = { name: 'Notebook Vymyšlený-Pomněnkový', kind: 'computer' };
                    });
                    const fits = await dress(page);
                    await dropResult(page);
                    await expect(toast(page, 'Notebook')).toBeVisible();
                    await fits('.toast.toast--progress', '5-vlastni-bezi');
                    b.handover!.reviewHold = false;
                    await expect(page.locator('#handover-accept-modal')).toHaveCount(0);
                    const done = page.locator('.toast:not(.toast--progress)').filter({ hasText: 'Notebook' });
                    await expect(done.first()).toBeVisible({ timeout: 20_000 });
                    await fits('.toast:not(.toast--progress)', '6-vlastni-zapsano');
                });

                test(`${lang}, ${width} px, ${theme}: what is left, the file handed over and the Diary, nothing runs over`, async ({ page }) => {
                    const from = { name: NAME, kind: 'person' };
                    const b = await setup(page, undefined, FEATURES, { waiting: [...handedRows(NAME), leftItem({ from })] as never, log: [diaryEntry({ tasks: ['T0043'], n: 2, from })] as never });
                    b.handover!.results.set(LEFT.slice(4), {
                        result: LEFT.slice(4), state: 'accepted', at: '2026-12-27T09:00:00Z', written: { new: 6, changes: 1 }, left: 2, undo: true,
                        decisions: [{ title: 'Narození', person: { id: 'P0051', name: NAME }, choice: 'take', agentChoice: 'take', by: 'agent', reason: 'Datum v zápisu je čitelné a souhlasí s křtem.' }],
                    });
                    const fits = await dress(page);
                    const seen = async (at: Locator): Promise<void> => expect(() => at.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass({ timeout: 10_000 });
                    const file = await openWaiting(page, lang === 'de' ? '3 Aufgaben' : '3 úkoly');
                    await seen(file.locator('.handover-left-row'));
                    await fits('#research-overview', '7-predano');
                    const left = await openWaiting(page, lang === 'de' ? 'Noch zu entscheiden' : 'Zbývá rozhodnout');
                    await seen(left);
                    await fits('#research-overview', '8-zbyva');
                    await page.evaluate(() => (window.Strom.UI as unknown as { showOverviewDiary(): void }).showOverviewDiary());
                    await expect(async () => {
                        if (!await overview(page).locator('.handover-diary-look').count()) await overview(page).getByText(lang === 'de' ? 'Weitere Änderungen' : 'Další změny', { exact: true }).click({ timeout: 1_000 });
                        await overview(page).locator('.handover-diary-look[aria-expanded="false"]').first().click({ timeout: 1_000 });
                    }).toPass({ timeout: 10_000 });
                    await seen(overview(page).locator('.handover-decided').first());
                    await fits('#research-overview', '9-denik');
                });
            }
        }
    }
});
