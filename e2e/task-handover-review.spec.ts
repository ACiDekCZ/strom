import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, type FakeBridge } from './research-bridge.js';
import { handoverFake, type HandoverFake, type HandoverWay } from '../src/__tests__/helpers/handover-fake';
import { buildZip } from '../src/zip';

/**
 * The research's agent looks at a result being accepted (spec 201 A5): it only fills the choices in, a person writes them
 * by one click. Against the fake bridge, sealed through the pairing.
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

const FEATURES = ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', 'task.handover', 'task.handover.many', 'task.handover.device'];

async function setup(page: Page, fake?: (h: HandoverFake, plan: Rec) => void, features = [...FEATURES, 'task.handover.review'], bridge: Partial<FakeBridge> = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const h = handoverFake(samples());
    h.status = { handed: [], jobs: [] };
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
const go = (page: Page): Locator => page.locator('#handover-review-go');
const write = (page: Page): Locator => page.locator('#handover-accept-do');
const asked = (b: FakeBridge, route: string): Rec[] => b.handover!.asked.filter(a => a.route === route).map(a => a.body as Rec);
const accepts = (b: FakeBridge): Rec[] => asked(b, 'POST device/handover/accept');
const starts = (b: FakeBridge): number => b.handover!.asked.filter(a => /^POST handover\/files\/[^/]+\/review$/.test(a.route)).length;

test.describe('The agent looks at a result', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('its proposals are filled in with a reason and confirmed as they are; nothing is written before', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await expect(row(page)).toContainText('Nothing is written without confirming.');
        await expect(go(page)).toContainText('Let the agent review');
        expect(starts(b)).toBe(0);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        await expect(lead(page)).toContainText('The agent reviewed 3 items and filled in the choices.');
        const tick = page.locator(`#handover-take-${CHANGE}`);
        await expect(tick).toBeChecked();
        const item = dialog(page).locator('.handover-changes li');
        await expect(item).toContainText('proposed by the agent');
        await expect(item).toContainText('Reason: Datum v zápisu je čitelné a souhlasí s křtem.');
        await expect(page.locator('#handover-same-later')).toHaveAttribute('aria-checked', 'true');
        await expect(dialog(page)).toContainText('The agent was not sure.');
        const off = page.locator(`#handover-new-take-${NEW}`);
        await expect(off).not.toBeChecked();
        await expect(dialog(page)).toContainText('written 14. 3. 1843, on the scan 11. 3. 1843');
        expect(accepts(b)).toHaveLength(0);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)).toEqual([expect.objectContaining({ take: [CHANGE], same: { [SAME]: 'later' }, skip: [NEW], review: true })]);
        await expect(dialog(page)).toContainText('Decided as the agent proposed: 2.');
        await expect(dialog(page)).toContainText('Not written: 1 new item.');
        expect(starts(b)).toBe(1);
    });

    test('a part of it changed by hand: labelled, and what goes is what the person chose', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        await page.locator(`#handover-take-${CHANGE}`).uncheck();
        await expect(dialog(page).locator('.handover-changes li')).toContainText('changed');
        await expect(dialog(page).locator('.handover-changes li')).toContainText('The agent proposed taking it over');
        await page.locator('#handover-same-other').click();
        await expect(lead(page)).toContainText('All decided.');
        await page.locator(`#handover-new-take-${NEW}`).check();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        const [body] = accepts(b);
        expect(body).toMatchObject({ take: [], same: { [SAME]: 'other' }, review: true });
        expect(body).not.toHaveProperty('skip');
        await expect(dialog(page)).toContainText('Changed by hand: 2.');
    });

    test('stopped: what it managed stays filled in, the rest is by hand or looked at later', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toContainText('1 of 3 items', { timeout: 20_000 });
        b.handover!.reviewHold = true;
        await page.locator('#handover-review-stop').click();
        await expect(row(page)).toContainText('The review was stopped at');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        b.handover!.reviewHold = false;
        await expect(page.locator('#handover-review-again')).toContainText('Review the rest');
        await page.locator('#handover-review-again').click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        expect(asked(b, b.handover!.asked.filter(a => a.route.endsWith('/review') && a.route.startsWith('POST')).slice(-1)[0]!.route).slice(-1)[0]!.items).not.toContain(CHANGE);
    });

    test('decided by hand while it runs: the agent does not write over it', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', /queued|running/);
        await expect(dialog(page)).toContainText('awaiting review');
        await page.locator('#handover-same-same').click();
        b.handover!.reviewHold = false;
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        await expect(page.locator('#handover-same-same')).toHaveAttribute('aria-checked', 'true');
        await expect(dialog(page)).toContainText('The agent proposed nothing, it was not sure');
    });

    test('a limit, a failure and no agent: said, and deciding by hand works as before', async ({ page }) => {
        const b = await setup(page, h => { h.reviewFails = { code: 'review.limit', params: { at: new Date('2026-12-27T14:30:00').toISOString() } }; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toContainText('it reached its usage limit, the next try works from 2:30', { timeout: 20_000 });
        await page.waitForTimeout(3000);
        expect(starts(b)).toBe(1);
        b.handover!.reviewFails = { code: 'review.failed' };
        await page.locator('#handover-review-again').click();
        await expect(row(page)).toContainText('The agent did not finish the review.', { timeout: 20_000 });
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
    });

    test('no agent on the computer', async ({ page }) => {
        await setup(page, h => { h.reviewFails = { code: 'review.no-agent' }; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toContainText('there is none on this computer', { timeout: 20_000 });
    });

    test('the research changed after the look: a fallen proposal fills nothing in and only it is looked at again', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        const plan = b.handover!.samples.plan as Rec;
        plan.base = 'd92f13ea';
        (plan.changes as Rec[])[0]!.now = 'asi 1845';
        b.handover!.fallen = [CHANGE];
        await write(page).click();
        await expect(lead(page)).toContainText('1 proposal no longer holds');
        await expect(page.locator(`#handover-take-${CHANGE}`)).not.toBeChecked();
        await expect(dialog(page)).toContainText('no longer holds: the research changed meanwhile (birth, now asi 1845)');
        await page.locator(`#handover-again-${CHANGE}`).click();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked({ timeout: 20_000 });
        const last = b.handover!.asked.filter(a => /^POST .*\/review$/.test(a.route)).slice(-1)[0]!.body;
        expect(last).toEqual({ base: 'd92f13ea', items: [CHANGE] });
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b).slice(-1)[0]).toMatchObject({ base: 'd92f13ea', take: [CHANGE], review: true });
    });

    test('closed while it runs: said when it is done, and on with the choices made', async ({ page }) => {
        const b = await setup(page, h => { h.reviewHold = true; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', /queued|running/);
        await page.locator('#handover-same-other').click();
        await page.locator('#handover-accept-close').click();
        await expect(dialog(page)).toHaveCount(0);
        b.handover!.reviewHold = false;
        const on = page.getByRole('button', { name: 'Continue accepting…' }).first();
        await expect(on).toBeVisible({ timeout: 20_000 });
        await on.click();
        await expect(row(page)).toHaveAttribute('data-state', 'done');
        await expect(page.locator('#handover-same-other')).toHaveAttribute('aria-checked', 'true');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        expect(accepts(b)).toHaveLength(0);
        expect(starts(b)).toBe(1);
    });

    test('the agent reviews another result just now: said, nothing followed as its own, asked again later', async ({ page }) => {
        const b = await setup(page, h => { h.reviewOther = 'c'.repeat(64); });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toContainText('The agent is reviewing another result just now.');
        await expect(row(page)).toHaveAttribute('data-state', 'refused');
        await page.waitForTimeout(2500);
        await expect(row(page)).toHaveAttribute('data-state', 'refused');
        expect(starts(b)).toBe(1);
        b.handover!.reviewOther = undefined;
        await page.locator('#handover-review-again').click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
        expect(starts(b)).toBe(2);
    });

    test('done without an answer is not a review done: every item says so and is asked again', async ({ page }) => {
        const b = await setup(page, h => { h.reviewSilent = true; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toContainText('The agent gave no answer on 3 items', { timeout: 20_000 });
        await expect(row(page)).not.toContainText('proposed by the agent');
        await expect(dialog(page).locator('.handover-changes li')).toContainText('not reviewed');
        await expect(lead(page)).not.toContainText('The agent reviewed');
        b.handover!.reviewSilent = false;
        await page.locator('#handover-review-again').click();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked({ timeout: 20_000 });
        await expect(dialog(page).locator('.handover-changes li')).not.toContainText('not reviewed');
    });

    test('the research changed before the look began: the plan of now is read, with what still holds', async ({ page }) => {
        const b = await setup(page, h => { h.reviewFails = { code: 'review.failed', params: { reason: 'result.moved' } }; h.reviewHold = true; });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', /queued|running/);
        const plan = b.handover!.samples.plan as Rec;
        plan.base = 'd92f13ea';
        (plan.changes as Rec[])[0]!.now = 'asi 1845';
        b.handover!.reviewHold = false;
        await expect(row(page)).toContainText('The research changed before the review ended.', { timeout: 20_000 });
        await expect(dialog(page).locator('.handover-changes li')).toContainText('asi 1845');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b).slice(-1)[0]).toMatchObject({ base: 'd92f13ea' });
    });

    test('without it all is as before, and an older research does not offer it', async ({ page }) => {
        const b = await setup(page, undefined, FEATURES);
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        await expect(row(page)).toHaveCount(0);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)[0]).not.toHaveProperty('review');
        expect(b.handover!.asked.some(a => a.route.includes('/review'))).toBe(false);
    });

    test('the agent\'s words are only text', async ({ page }) => {
        await setup(page, h => {
            const p = ((h.samples.review as Rec).proposals as Rec[])[0]!;
            p.reason = '<img src=x onerror="window.__bad=1"><a href="https://example.org">here</a>';
        });
        await dropResult(page);
        await go(page).click();
        await expect(dialog(page)).toContainText('Reason: <img src=x', { timeout: 20_000 });
        await expect(dialog(page).locator('a[href*="example"], img[src="x"]')).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { __bad?: number }).__bad)).toBeUndefined();
    });

    test('a result of three tasks: looked at whole, the proposals at the items of each', async ({ page }) => {
        const tasks = ['T0042', 'T0043', 'T0044'].map((id, i) => ({ id, what: `Úkol ${i + 1}`, done: true }));
        const way: HandoverWay = { tasks, results: [{ n: 1, tasks: tasks.map(t => ({ id: t.id, done: true })) }], accepted: [] };
        const keys = tasks.map(t => `cccc0000${t.id.slice(1)}`);
        const b = await setup(page, h => {
            h.way = way;
            (h.samples.review as Rec).proposals = [
                ...keys.map((key, i) => ({ key, choice: i === 1 ? 'skip' : 'take', reason: `Důvod ${i + 1}`, valid: true })), { key: SAME, choice: 'same', reason: 'Rok i rodiče sedí.', valid: true },
            ];
        });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 30_000 });
        await expect(dialog(page).locator('.handover-part')).toHaveCount(4);
        for (const [i, k] of keys.entries()) {
            await expect(page.locator(`#handover-take-${k}`)).toBeChecked({ checked: i !== 1 });
            await expect(dialog(page).locator('.handover-part').filter({ has: page.locator(`#handover-take-${k}`) })).toContainText(`Důvod ${i + 1}`);
        }
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)[0]).toMatchObject({ take: [keys[0], keys[2]], same: { [SAME]: 'same' }, review: true });
        await expect(dialog(page)).toContainText('Decided as the agent proposed: 4.');
    });

    /** The task as it waits in the research, so its row can say how the look stands. */
    const waits = (h: HandoverFake, plan: Rec): Rec[] => {
        h.status = { ...(h.samples.status as { handover: Rec }).handover, jobs: [] };
        const waiting = structuredClone((h.samples.status as Rec).waiting) as Rec[];
        (plan.result as Rec).n = 1;
        return waiting;
    };
    const handedRow = (page: Page): Locator => page.locator('#research-overview .research-overview__waiting-item').filter({ hasText: 'Karel Ukázkový' }).first();
    /** The row unfolded; the overview may be redrawn meanwhile. */
    const openRow = async (page: Page): Promise<Locator> => {
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        const detail = handedRow(page).locator('.handover-detail');
        await expect(async () => {
            if (!await detail.count()) await handedRow(page).locator('.research-overview__waiting-row').click({ timeout: 1_000 });
            await expect(detail).toBeVisible({ timeout: 1_000 });
        }).toPass({ timeout: 10_000 });
        return detail;
    };

    test('closed while it runs: the row of the task says so, goes on to it and stops it', async ({ page }) => {
        const s = samples();
        const waiting = waits(handoverFake(s), s.plan as Rec);
        const b = await setup(page, (h, plan) => { waits(h, plan); h.reviewHold = true; }, undefined, { waiting: waiting as never });
        await dropResult(page);
        await go(page).click();
        await expect(row(page)).toHaveAttribute('data-state', /queued|running/);
        await page.locator('#handover-accept-close').click();
        const detail = await openRow(page);
        await expect(detail).toContainText('The agent is reviewing result 1');
        await detail.locator('[data-handover="review-stop"]').click();
        await expect(detail).toContainText('The review was stopped at');
        expect(b.handover!.review!.state).toBe('stopped');
        await detail.locator('[data-handover="continue"]').click();
        await expect(row(page)).toHaveAttribute('data-state', 'stopped');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        await page.locator('#handover-accept-close').click();
        await expect(page.locator('[data-handover="continue"]')).toHaveCount(0);
    });

    test('a page loaded again: the research says the look of a result put aside, the row leads to it and stops it', async ({ page }) => {
        const s = samples();
        const waiting = waits(handoverFake(s), s.plan as Rec);
        const review: Rec = { file: 'ab'.repeat(32), result: 'fda62b36-f7af-477d-a0fe-da1729d8cb89', state: 'running', auto: false, done: 1, total: 3 };
        (waiting.find(w => w.kind === 'handed')!.handed as Rec).review = review;
        const b = await setup(page, (h, plan) => {
            waits(h, plan);
            h.reviewHold = true;
            h.files[review.file as string] = { ...(h.samples.fileResult as Rec), file: review.file };
            h.review = { state: 'running', done: 1, total: 3, base: String(plan.base), items: null, before: [] };
        }, undefined, { waiting: waiting as never });
        const detail = await openRow(page);
        await expect(detail).toContainText('The agent is reviewing the result · 1 of 3 items. Nothing has been written.');
        // Told with every status: the row follows it.
        review.done = 2;
        await poll(page);
        await expect(detail).toContainText('2 of 3 items');
        await detail.locator('[data-handover="review-stop"]').click();
        await expect.poll(() => b.handover!.review!.state).toBe('stopped');
        review.state = 'stopped';
        await poll(page);
        await expect(detail).toContainText('The review was stopped at 2 of 3 items.');
        await expect(detail.locator('[data-handover="review-stop"]')).toHaveCount(0);
        await detail.locator('[data-handover="continue"]').click();
        await expect(row(page)).toHaveAttribute('data-state', 'stopped');
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        expect(starts(b)).toBe(0);
    });

    test('a conflict that came with a result: the agent\'s proposal stands at it in Awaiting action', async ({ page }) => {
        const reason = '<b>V křestním zápisu</b> je mlynář.';
        await setup(page, undefined, undefined, {
            waiting: [{
                id: 'X0002', what: 'Matěj Lhoták: Povolání – podkovář, 1845 × mlynář, 1845', kind: 'conflict', section: 'decide', phase: 'todo', actions: [], at: '2026-12-27T09:00:00Z',
                group: { key: 'conflicts', name: 'Conflicts', kind: 'other' }, take: true, fact: 'value', person: 'P0002', values: { user: 'podkovář, 1845', research: 'mlynář, 1845' },
                proposal: { at: '2026-12-27T09:00:00Z', by: 'Agent', choice: 'proposed', reason },
            }] as never,
        });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(page.locator('#research-overview .waiting-choice__proposed')).toHaveText(`The agent proposes: mlynář, 1845. Reason: ${reason}`);
    });

    const dir = process.env.HANDOVER_SNAPS;
    for (const lang of dir ? ['de', 'cs'] as const : ['de'] as const) {
        for (const theme of ['light', 'dark'] as const) {
            for (const width of [1440, 1024, 390]) {
                test(`${lang}, ${width} px, ${theme}: nothing runs over`, async ({ page }) => {
                    const NAME = 'Maxmilián Vymyšlený-Pomněnkový';
                    const s = samples();
                    const waiting = waits(handoverFake(s), s.plan as Rec);
                    const b = await setup(page, (h, plan) => {
                        waits(h, plan);
                        h.reviewHold = true;
                        for (const x of [...plan.changes as Rec[], ...plan.new as Rec[], ...plan.conflicts as Rec[]]) if (x.person) (x.person as Rec).name = NAME;
                        for (const x of plan.same as Rec[]) { (x.tree as Rec).name = NAME; (x.result as Rec).name = NAME; }
                        const more = { key: 'e7712fd09b48', choice: 'proposed', reason: 'Zápis v matrice je z téhož roku a jména rodičů souhlasí.', valid: true };
                        ((h.samples.review as Rec).proposals as Rec[]).push(more);
                    }, undefined, { waiting: waiting as never });
                    await page.setViewportSize({ width, height: 900 });
                    await page.evaluate(([t, l]) => {
                        window.Strom.SettingsManager.setTheme(t as never);
                        window.Strom.UI.setLanguage(l as never);
                    }, [theme, lang]);
                    const fits = async (sel: string, name: string): Promise<void> => {
                        await expect(page.locator(sel).first()).toBeVisible();
                        expect(await page.evaluate(q => {
                            const root = document.querySelector(q)!;
                            return [root, ...root.querySelectorAll('.modal, .modal-body, .handover-body, .handover-review, .handover-item, .handover-item-text, .handover-sec, .buttons, .handover-detail, .research-overview__waiting-item')]
                                .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.className);
                        }, sel), name).toEqual([]);
                    // Nothing lies over it: the overview fills a phone.
                    expect(await page.evaluate(q => {
                        const r = document.querySelector(q)!.getBoundingClientRect();
                        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(q);
                    }, sel), `${name} on top`).toBe(true);
                        if (!dir) return;
                        await page.screenshot({ path: `${dir}/${name}-${lang}-${width}-${theme}.png` });
                    };
                    await dropResult(page);
                    await expect(go(page)).toBeVisible();
                    await fits('#handover-accept-modal', '1-nabidka');
                    await go(page).click();
                    await expect(row(page)).toHaveAttribute('data-state', /queued|running/);
                    await fits('#handover-accept-modal', '2-bezi');
                    await page.locator('#handover-accept-close').click();
                    const detail = await openRow(page);
                    await expect(() => detail.scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass({ timeout: 10_000 });
                    await fits('#research-overview', '3-detail');
                    await expect(async () => { await detail.locator('[data-handover="continue"]').click({ timeout: 1_000 }); }).toPass({ timeout: 10_000 });
                    b.handover!.reviewHold = false;
                    await expect(row(page)).toHaveAttribute('data-state', 'done', { timeout: 20_000 });
                    await fits('#handover-accept-modal', '4-posouzeno');
                    await page.locator('#handover-same-other').click();
                    await page.locator('#handover-same-other').scrollIntoViewIfNeeded();
                    await fits('#handover-accept-modal', '5-zmeneno');
                    const plan = b.handover!.samples.plan as Rec;
                    plan.base = 'd92f13ea';
                    (plan.changes as Rec[])[0]!.now = 'asi 1845';
                    b.handover!.fallen = [CHANGE, NEW];
                    await write(page).click();
                    await expect(page.locator(`#handover-again-${CHANGE}`)).toBeVisible();
                    await fits('#handover-accept-modal', '6-neplati');
                    b.handover!.reviewFails = { code: 'review.limit', params: { at: new Date('2026-12-27T14:30:00').toISOString() } };
                    await page.locator('#handover-review-again').click();
                    await expect(row(page)).toHaveAttribute('data-state', 'failed', { timeout: 20_000 });
                    // Ticked again by the agent: nothing says it still has to be.
                    await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
                    await expect(dialog(page)).not.toContainText(lang === 'de' ? 'wenn erneut angehakt' : 'znovu zaškrtne');
                    await fits('#handover-accept-modal', '7-limit');
                    await write(page).click();
                    await expect(page.locator('#handover-accept-do')).toHaveCount(0);
                    await fits('#handover-accept-modal', '8-prijato');
                });
            }
        }
    }
});
