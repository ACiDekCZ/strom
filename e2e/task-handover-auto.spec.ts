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
        await expect(lead(page)).toContainText('The agent wrote 6 new and 1 change. 2 left to decide', { timeout: 20_000 });
        await expect(lead(page)).toContainText('maybe the same person');
        const decided = dialog(page).locator('.handover-decided li');
        await expect(decided).toHaveCount(1);
        await expect(decided).toContainText('decided by the agent');
        await expect(decided).toContainText('taken over');
        await expect(decided).toContainText('Reason: Datum v zápisu je čitelné a souhlasí s křtem.');
        await expect(dialog(page)).toContainText('The conflict waits in Awaiting action');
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

    test('one\'s own computer: no overview, how far it is, what was written; undone from there', async ({ page }) => {
        const b = await setup(page, (h, plan) => { h.reviewHold = true; sure(h); undoable(h); fromComputer(plan); });
        await dropResult(page);
        await expect(toast(page, 'The agent is reviewing the result from the computer Notebook')).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(accepts(b)).toEqual([expect.objectContaining({ own: true, auto: true })]);
        b.handover!.reviewHold = false;
        const done = toast(page, 'From the computer Notebook the agent wrote 6 new and 1 change.');
        await expect(done).toContainText('2 left to decide in Awaiting action.', { timeout: 20_000 });
        await done.getByRole('button', { name: 'Undo accepting' }).click();
        await page.locator('#handover-undo-do').click();
        // Said; the newer word of the tree in step may stand over it for a while.
        await expect(toast(page, 'Task T0042 is handed over again.')).toBeAttached();
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(1);
        expect(byHand(b)).toHaveLength(0);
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
        // No file is taken while the tree loads after the undo.
        await expect(toast(page, 'The acceptance is undone.')).toBeAttached();
        await expect(toast(page, 'In sync with the research')).toBeVisible({ timeout: 15_000 });
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeEnabled();
        expect(starts(b)).toBe(1);
    });

    test('closed while it runs: it goes on, said when written, shown with the rest', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; });
        await dropResult(page);
        await expect(row(page)).toHaveAttribute('data-state', 'auto');
        await page.locator('#handover-accept-close').click();
        b.handover!.reviewHold = false;
        const said = toast(page, 'The agent wrote 6 new and 1 change.');
        await expect(said).toBeVisible({ timeout: 20_000 });
        await said.getByRole('button', { name: 'Show' }).click();
        await expect(lead(page)).toContainText('2 left to decide');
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
        await expect(lead(page)).toContainText('did not take over 1 change. 2 left to decide', { timeout: 30_000 });
        await expect(dialog(page).locator('.handover-decided li')).toHaveCount(2);
        await expect(page.locator(`#handover-take-${keys[2]}`)).not.toBeChecked();
        await expect(page.locator(`#handover-take-${keys[0]}`)).toHaveCount(0);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(byHand(b)).toEqual([expect.objectContaining({ take: [], same: { [SAME]: 'same' } })]);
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
});
