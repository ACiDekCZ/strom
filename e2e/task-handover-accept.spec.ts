import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, researchGed, type FakeBridge } from './research-bridge.js';
import { decideRoute } from './research-conflict.js';
import { handoverFake, type HandoverFake } from '../src/__tests__/helpers/handover-fake';
import { buildZip } from '../src/zip';

/**
 * A result of a task handed over taken into the research (spec 201 A3): what it brings, what was ticked and said is all
 * that goes, nobody is joined by itself, and the acceptance undone. Against the fake bridge, sealed through the pairing.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec & { features: string[] } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const CHANGE = 'c3e18a5f7d02';
const SAME = '5d94b0e6a1c7';
const RESULT = '51aa7c3e-08d2-4f6b-9b17-e4c0a2d85f63';

const enc = new TextEncoder();
const RESULT_FILE = [...buildZip([
    { path: 'README.txt', data: enc.encode('Strom') },
    { path: 'strom-task.json', data: enc.encode(JSON.stringify({ kind: 'strom-task-result', format: 1, minFormat: 1, needs: [] })) },
], new Date('2026-12-24T10:00:00'))];

async function dropResult(page: Page, name = 'T0042 result.zip'): Promise<void> {
    const dataTransfer = await page.evaluateHandle(({ name, bytes }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], name, { type: 'application/zip' }));
        return dt;
    }, { name, bytes: RESULT_FILE });
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}

interface Setup { can?: boolean; paired?: boolean; fake?: (h: HandoverFake, plan: Rec) => void; bridge?: Partial<FakeBridge>; ged?: string }

async function setup(page: Page, o: Setup = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const h = handoverFake(samples());
    h.status = { handed: [], jobs: [] };
    o.fake?.(h, h.samples.plan as Rec);
    const b = await fakeBridge(page, {
        features: ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', ...(o.can === false ? [] : ['task.handover', 'task.handover.device'])],
        links: ['send', 'open', 'live', 'app', 'setup', 'work', 'task'], handover: h, ...o.bridge,
    });
    await openResearch(page, { ged: o.ged });
    await page.clock.resume();
    await poll(page);
    if (o.paired !== false) await pairHere(page);
    return b;
}

const dialog = (page: Page): Locator => page.locator('#handover-accept-modal');
const undoDialog = (page: Page): Locator => page.locator('#handover-undo-modal');
const lead = (page: Page): Locator => page.locator('#handover-accept-lead');
const write = (page: Page): Locator => page.locator('#handover-accept-do');
const asked = (b: FakeBridge, route: string): Rec[] => b.handover!.asked.filter(a => a.route === route).map(a => a.body as Rec);
const accepts = (b: FakeBridge): Rec[] => asked(b, 'POST device/handover/accept');
const only = (plan: Rec, keep: Rec): void => {
    Object.assign(plan, { new: [], changes: [], same: [], conflicts: [], leads: [], notes: [], counts: { new: 0, changes: 0, same: 0, conflicts: 0, leads: 0, notes: 0 } }, keep);
};
const change = (n: number, more: Rec = {}): Rec => ({
    n, key: `aa000000000${n}`, sort: 'change', person: { id: `P01${String(n).padStart(2, '0')}`, name: `Osoba ${n} Ukázková` }, field: 'birth.date', now: `asi 18${40 + n}`, proposed: `1. 1. 18${40 + n}`, ...more,
});
const person = (n: number): Rec => ({ n: 50 + n, key: `bb000000000${n}`, tree: { id: `P02${n}`, name: `Marie ${n} Ukázková`, born: '1846' }, result: { name: `Marie ${n} Ukázková`, born: '1846' }, brings: { facts: 1 } });

test.describe('Accepting a result', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('all that it brings, and only what was ticked and said is written', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await expect(dialog(page).locator('h2')).toHaveText('Accept the result');
        await expect(dialog(page).locator('.handover-sub')).toHaveText('T0042 Najít křest osoby Josef Vzorný · result 1 from: Karel Ukázkový');
        await expect(lead(page)).toContainText('Done task.');
        await expect(lead(page)).toContainText('1 item left to decide: maybe the same person.');
        // Nothing is ticked or said beforehand.
        const tick = page.locator(`#handover-take-${CHANGE}`);
        await expect(tick).not.toBeChecked();
        await expect(dialog(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
        await expect(dialog(page)).toContainText('now asi 1843 → proposed 12. 3. 1843');
        await expect(dialog(page)).toContainText('Not overwritten. Added to Awaiting action');
        await expect(dialog(page)).toContainText('Pohřben možná v Horní Lhotce');
        await expect(dialog(page)).toContainText('note from: Karel Ukázkový');
        await expect(page.locator('#handover-accept-note')).toContainText('Nothing has been written yet.');
        // The scan of the change, opened whole and back.
        const thumb = page.locator(`#handover-scan-change-${CHANGE}`);
        await expect.poll(() => thumb.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(320);
        await thumb.click();
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeVisible();
        // The new ones: a page at a time.
        await page.locator('#handover-new-open').click();
        await expect(page.locator('#handover-new-list > li')).toHaveCount(2);
        await page.locator('#handover-new-more').click();
        await expect(page.locator('#handover-new-list > li')).toHaveCount(3);
        expect(accepts(b)).toHaveLength(0);

        await tick.check();
        await page.locator('#handover-same-same').click();
        await expect(lead(page)).toContainText('All decided.');
        await expect(write(page)).toHaveText(/^Write .*join 1 person$/);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)).toEqual([expect.objectContaining({ base: 'c81f02d9', take: [CHANGE], same: { [SAME]: 'same' } })]);
        await expect(lead(page)).toContainText('Task T0042 is done.');
        await expect(dialog(page)).toContainText('Awaiting a decision: 1 conflict');
        await page.locator('#handover-accept-close').click();
        await expect(dialog(page)).toHaveCount(0);
    });

    test('why a change was made, how certain it is and whom a record was joined into; foreign markup stays text', async ({ page }) => {
        await setup(page, { fake: (_h, plan) => only(plan, {
            changes: [
                change(1, { now: '1820', proposed: '1820', status: { now: 'možné', proposed: 'doložené' }, reason: '<img src=x onerror="window.__bad=1"><a href="https://example.org">here</a>' }),
                { n: 2, key: 'aa0000000002', sort: 'gone', person: { id: 'P0102', name: 'Dorota Ukázková' }, field: 'person', now: 'Dorota Ukázková', into: { id: 'P0109', name: 'Dorota Vzorná' } },
                { n: 3, key: 'aa0000000003', sort: 'task', title: 'Svatba Prokopa', field: 'task', proposed: 'Dohledat svatbu Prokopa' },
            ],
            conflicts: [{ n: 4, key: 'cc0000000004', why: 'both', title: 'Matrika Lhoty', field: 'source.title', now: 'A', proposed: 'B' }],
            counts: { new: 0, changes: 3, same: 0, conflicts: 1, leads: 0, notes: 0 },
        }) });
        await dropResult(page);
        await expect(dialog(page)).toContainText('the value stays: 1820');
        await expect(dialog(page)).toContainText('certainty: možné → doložené');
        await expect(dialog(page)).toContainText('Reason in the result: <img src=x');
        await expect(dialog(page)).toContainText('joined into: Dorota Vzorná');
        await expect(dialog(page)).toContainText('Svatba Prokopa');
        await expect(dialog(page)).toContainText('Matrika Lhoty');
        await expect(dialog(page).locator('a[href*="example"], img[src="x"]')).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { __bad?: number }).__bad)).toBeUndefined();
        await expect(page.locator('#handover-take-aa0000000001')).toBeEnabled();
    });

    test('nothing ticked, nobody decided: no change goes and the person is new with a question', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await expect(page.locator('#handover-accept-note')).toContainText('A change not ticked stays as it is');
        await expect(page.locator('#handover-accept-note')).toContainText('added as new, with a question in Awaiting action');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        const [sent] = accepts(b);
        expect(sent!.take).toEqual([]);
        expect(Object.values((sent!.same ?? {}) as Rec)).not.toContain('same');
        await expect(dialog(page)).toContainText('Not taken over: 1 change. This file offers it again.');
        await expect(dialog(page)).toContainText('1 conflict, Marie Ukázková (maybe the same person)');
    });

    for (const [choice, waits] of [['other', false], ['later', true]] as const) {
        test(`maybe the same person: "${choice}"`, async ({ page }) => {
            const b = await setup(page);
            await dropResult(page);
            await page.locator(`#handover-same-${choice}`).click();
            await expect(page.locator(`#handover-same-${choice}`)).toHaveAttribute('aria-checked', 'true');
            await write(page).click();
            await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
            expect(accepts(b)[0]!.same).toEqual({ [SAME]: choice });
            await expect(dialog(page).locator('.handover-row')).toHaveText(waits ? /Marie Ukázková \(maybe the same person\)/ : /^Awaiting a decision: 1 conflict(?!, )/);
        });
    }

    test('a tick taken back is not written; many changes with one box for all', async ({ page }) => {
        const b = await setup(page, { fake: (_h, plan) => only(plan, { changes: [1, 2, 3, 4, 5, 6, 7].map(n => change(n)), counts: { new: 0, changes: 7 } }) });
        await dropResult(page);
        const all = page.locator('#handover-take-all');
        await all.check();
        await expect(page.locator('#handover-sec-changes')).toHaveText('Changes (7) · 7 picked');
        await page.locator('#handover-take-aa0000000003').uncheck();
        await expect(page.locator('#handover-sec-changes')).toHaveText('Changes (7) · 6 picked');
        expect(await all.evaluate((i: HTMLInputElement) => i.indeterminate)).toBe(true);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect((accepts(b)[0]!.take as string[]).sort()).toEqual([1, 2, 4, 5, 6, 7].map(n => `aa000000000${n}`));
    });

    test('several people maybe the same: each on its own, the undecided are new', async ({ page }) => {
        const b = await setup(page, { fake: (_h, plan) => only(plan, { same: [1, 2, 3].map(person), counts: { new: 0, same: 3 } }) });
        await dropResult(page);
        await expect(dialog(page).locator('.handover-same-nav')).toContainText('1 of 3');
        await page.locator('#handover-same-same').click();
        await page.locator('#handover-same-next').click();
        await expect(dialog(page).locator('.handover-pname').first()).toHaveText('Marie 2 Ukázková');
        await expect(dialog(page).locator('[role="radio"][aria-checked="true"]')).toHaveCount(0);
        await page.locator('#handover-same-other').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        const same = accepts(b)[0]!.same as Rec;
        expect(same.bb0000000001).toBe('same');
        expect(same.bb0000000002).toBe('other');
        expect(same.bb0000000003 ?? 'later').toBe('later');
    });

    test('an unfinished task: said so, back to the queue', async ({ page }) => {
        await setup(page, {
            fake: (h, plan) => {
                (plan.result as Rec).done = false;
                (h.samples.accepted as Rec).tasks = [{ id: 'T0042', state: 'waiting' }];
            },
        });
        await dropResult(page);
        await expect(lead(page)).toContainText('Unfinished task.');
        await write(page).click();
        await expect(lead(page)).toContainText('Task T0042 went back to the queue.');
    });

    test('the second result: what was not taken from the first comes only with another value', async ({ page }) => {
        await setup(page, {
            fake: (_h, plan) => {
                (plan.result as Rec).n = 2;
                plan.before = { n: 1, notTaken: 2 };
            },
        });
        await dropResult(page);
        await expect(dialog(page).locator('.handover-sub')).toContainText('result 2 from: Karel Ukázkový');
        await expect(page.locator('#handover-sec-changes')).toHaveText('Changes with another value (1)');
        await expect(dialog(page)).toContainText('Of result 1, not taken over: 2.');
    });

    test('the same file again: said, nothing written twice', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await write(page).click();
        await page.locator('#handover-accept-close').click();
        // A file dropped while the version just written loads is not taken (the tree is locked): dropped again after it.
        await expect(async () => {
            await dropResult(page, 'copy.zip');
            await expect(lead(page)).toBeVisible({ timeout: 1000 });
        }).toPass();
        await expect(lead(page)).toContainText('Result 1 was already accepted');
        await expect(lead(page)).toContainText('Nothing new is written.');
        await expect(write(page)).toHaveCount(0);
        await page.locator('#handover-accept-close').click();
        expect(accepts(b)).toHaveLength(1);
    });

    test('a result accepted with a rest: the rest is decided', async ({ page }) => {
        const b = await setup(page, {
            fake: (_h, plan) => only(plan, { same: (samples().plan as Rec).same, counts: { new: 0, same: 1 }, again: { at: '2026-12-26T10:00:00Z' } }),
        });
        await dropResult(page);
        await expect(lead(page)).toContainText('Still to decide from it: Marie Ukázková, maybe the same person.');
        await page.locator('#handover-accept-decide').click();
        await page.locator('#handover-same-other').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)[0]).toMatchObject({ take: [], same: { [SAME]: 'other' } });
    });

    test('a task done or dropped meanwhile: asked first', async ({ page }) => {
        const b = await setup(page, { fake: (_h, plan) => { (plan.tasks as Rec[])[0]!.state = 'done'; } });
        await dropResult(page);
        await expect(lead(page)).toContainText('Task T0042 is done meanwhile.');
        expect(accepts(b)).toHaveLength(0);
        await page.locator('#handover-accept-on').click();
        await expect(write(page)).toBeVisible();
    });

    test('a result of another research, and one of none here: nothing is written', async ({ page }) => {
        const b = await setup(page, {
            fake: h => { h.samples.fileResult = { ...h.samples.fileResult as Rec, research: { id: '77777777-1111-4222-8333-444444444444', name: 'Jiní', here: false } }; },
        });
        await dropResult(page);
        const other = page.locator('#handover-in-modal');
        await expect(other).toContainText('The result belongs to the research Jiní. Nothing was written.');
        expect(accepts(b)).toHaveLength(0);
        await expect(dialog(page)).toHaveCount(0);
    });

    test('the research changed while deciding: nothing written, choices that hold are kept, the changed one asks again', async ({ page }) => {
        const b = await setup(page, {
            fake: (_h, plan) => { plan.changes = [(plan.changes as Rec[])[0]!, change(1), change(2)]; (plan.counts as Rec).changes = 3; },
        });
        await dropResult(page);
        await page.locator(`#handover-take-${CHANGE}`).check();
        await page.locator('#handover-take-aa0000000001').check();
        await page.locator('#handover-same-other').click();
        const plan = b.handover!.samples.plan as Rec;
        plan.base = 'd0000001';
        (plan.changes as Rec[])[1]!.now = '1850';
        await write(page).click();
        await expect(lead(page)).toContainText('The research changed meanwhile; nothing was written.');
        expect(b.handover!.done).toHaveLength(0);
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        await expect(page.locator('#handover-take-aa0000000001')).not.toBeChecked();
        await expect(dialog(page).locator('.is-moved')).toContainText('changed meanwhile');
        await expect(dialog(page).locator('.is-moved')).toContainText('now 1850 (asi 1841 before)');
        await expect(page.locator('#handover-same-other')).toHaveAttribute('aria-checked', 'true');
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)[1]).toMatchObject({ base: 'd0000001', take: [CHANGE], same: { [SAME]: 'other' } });
    });

    test('the connection lost, written all the same: the app finds it out, not twice', async ({ page }) => {
        const b = await setup(page, { fake: h => { h.lost = [{ route: 'POST device/handover/accept', done: true }]; } });
        await dropResult(page);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted', { timeout: 20_000 });
        expect(b.handover!.done.filter(d => d.action === 'accept')).toHaveLength(1);
    });

    test('the connection lost, nothing written: said, and accepted again on a word', async ({ page }) => {
        const b = await setup(page, { fake: h => { h.lost = [{ route: 'POST device/handover/accept', done: false }]; } });
        await dropResult(page);
        await page.locator(`#handover-take-${CHANGE}`).check();
        await write(page).click();
        await expect(lead(page)).toContainText('Nothing was written; the result can be accepted again.', { timeout: 20_000 });
        expect(b.handover!.done).toHaveLength(0);
        await page.locator('#handover-accept-again').click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        const sent = accepts(b);
        expect(sent.at(-1)!.take).toEqual([CHANGE]);
        expect(sent.at(-1)!.ask).toBe(sent[0]!.ask);
    });

    test('refused by the research: why, nothing written', async ({ page }) => {
        await setup(page, { fake: h => { h.replies['POST device/handover/accept'] = { status: 409, body: { error: 'x', code: 'task.accept-held' } }; } });
        await dropResult(page);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('The result was not accepted');
        await expect(dialog(page)).toContainText('An agent is working on the task now.');
        await expect(dialog(page)).toContainText('Nothing was written.');
    });

    const REFUSED: [string, number, string, boolean][] = [
        ['handover.archive', 409, 'This research is an archive or a sample; nothing is written to it.', false],
        ['handover.no-key', 409, 'The research has no signing key on this computer', false],
        ['handover.failed', 500, 'It did not work out in the research. Nothing changed; it can be tried again.', true],
    ];
    for (const [code, status, text, again] of REFUSED) {
        test(`${code}: its own sentence`, async ({ page }) => {
            await setup(page, { fake: h => { h.replies['POST device/handover/accept'] = { status, body: { error: 'the bridge says', text: 'the bridge says', code } }; } });
            await dropResult(page);
            await write(page).click();
            await expect(lead(page)).toContainText(text);
            await expect(dialog(page)).not.toContainText('the bridge says');
            await expect(page.locator('#handover-accept-retry')).toHaveCount(again ? 1 : 0);
        });
    }

    test('the research let the file go: said, put aside once more with the choices kept', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await page.locator(`#handover-take-${CHANGE}`).check();
        b.handover!.replies['POST device/handover/accept'] = { status: 404, body: { error: 'x', code: 'handover.file-gone' } };
        b.handover!.files = {};
        await write(page).click();
        await expect(lead(page)).toContainText('The research no longer has the file. It can be opened again.');
        delete b.handover!.replies['POST device/handover/accept'];
        await page.locator('#handover-accept-retry').click();
        await expect(page.locator(`#handover-take-${CHANGE}`)).toBeChecked();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b).at(-1)!.take).toEqual([CHANGE]);
    });

    test('one\'s own computer: no overview, one line below', async ({ page }) => {
        const b = await setup(page, { fake: (_h, plan) => { (plan.result as Rec).from = { name: 'Notebook', kind: 'computer' }; } });
        await dropResult(page);
        await expect(page.locator('.toast').filter({ hasText: 'Result from the computer Notebook written' }).first()).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(accepts(b)).toEqual([expect.objectContaining({ own: true })]);
        expect(accepts(b)[0]).not.toHaveProperty('take');
    });

    test('one\'s own computer, no agent: the acceptance undone from the notice', async ({ page }) => {
        const b = await setup(page, { fake: (h, plan) => {
            (plan.result as Rec).from = { name: 'Notebook', kind: 'computer' };
            h.samples.undoPreview = { ...h.samples.undoPreview as Rec, can: true, reasonCode: undefined, blocked: [] };
        } });
        await dropResult(page);
        const said = page.locator('.toast').filter({ hasText: 'Result from the computer Notebook written' }).first();
        await expect(said.getByRole('button', { name: 'Show', exact: true })).toBeVisible();
        await said.getByRole('button', { name: 'Undo accepting…', exact: true }).click();
        await expect(undoDialog(page).locator('h2')).toHaveText('Undo accepting?');
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(0);
        await page.locator('#handover-undo-do').click();
        await expect.poll(() => asked(b, 'POST device/handover/undo').length).toBe(1);
        await expect(undoDialog(page)).toHaveCount(0);
    });

    test('one\'s own computer, undone since: the overview, written only once confirmed, as another person\'s', async ({ page }) => {
        const b = await setup(page, { fake: (h, plan) => {
            (plan.result as Rec).from = { name: 'Notebook', kind: 'computer' };
            h.results.set(RESULT, { result: RESULT, state: 'undone', at: '2026-12-27T09:40:00Z', written: { new: 6 }, left: 0, undo: false, decisions: [] });
        } });
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        await expect(page.locator('#handover-same-same')).toBeEnabled();
        expect(accepts(b)).toHaveLength(0);
        await page.locator('#handover-same-same').click();
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        expect(accepts(b)).toHaveLength(1);
        expect(accepts(b)[0]).not.toHaveProperty('own');
        expect(accepts(b)[0]).toHaveProperty('same');
    });

    test('an older research: said, nothing sent', async ({ page }) => {
        const b = await setup(page, { can: false });
        await dropResult(page);
        await expect(page.locator('#handover-in-modal')).toBeVisible();
        await expect(dialog(page)).toHaveCount(0);
        expect(b.handover!.asked).toHaveLength(0);
    });
});

test.describe('Undoing an acceptance', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('right after it: what goes, then undone as a whole', async ({ page }) => {
        const b = await setup(page, { fake: h => { h.samples.undoPreview = { ...h.samples.undoPreview as Rec, can: true, reasonCode: undefined, blocked: [] }; } });
        await dropResult(page);
        await write(page).click();
        await page.locator('#handover-accept-undo').click();
        await expect(undoDialog(page).locator('h2')).toHaveText('Undo accepting?');
        await expect(undoDialog(page)).toContainText('Everything that result 1 from: Karel Ukázkový wrote goes.');
        await expect(undoDialog(page)).toContainText('Goes: 7 items. Returns to what it was: 2 items.');
        await expect(page.locator('#handover-undo-keep')).toBeFocused();
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(0);
        await page.locator('#handover-undo-do').click();
        await expect(undoDialog(page)).toHaveCount(0);
        // Said; the newer word of the tree in step may stand over it for a while.
        await expect(page.locator('.toast').filter({ hasText: 'The acceptance is undone. Task T0042 is handed over again.' }).first()).toBeAttached();
        expect(asked(b, 'POST device/handover/undo')).toEqual([expect.objectContaining({ result: RESULT })]);
    });

    for (const done of [true, false]) {
        test(`no answer to undoing: not known yet, then ${done ? 'it is undone' : 'nothing was written'}`, async ({ page }) => {
            const b = await setup(page, { fake: h => { h.samples.undoPreview = { ...h.samples.undoPreview as Rec, can: true, reasonCode: undefined, blocked: [] }; } });
            await dropResult(page);
            await write(page).click();
            await page.locator('#handover-accept-undo').click();
            b.handover!.lost.push({ route: 'POST device/handover/undo', done });
            await page.locator('#handover-undo-do').click();
            if (done) await expect(undoDialog(page)).toHaveCount(0, { timeout: 20_000 });
            else await expect(undoDialog(page)).toContainText('Nothing was written', { timeout: 20_000 });
            expect(asked(b, 'POST device/handover/undo')).toHaveLength(1);
        });
    }

    test('changed after it: who, what and when; nothing is undone', async ({ page }) => {
        const b = await setup(page);
        await dropResult(page);
        await write(page).click();
        await page.locator('#handover-accept-undo').click();
        await expect(undoDialog(page).locator('h2')).toHaveText('The acceptance cannot be undone');
        await expect(undoDialog(page)).toContainText('Josef Vzorný: changed after the acceptance (Narození změněno: 13. 3. 1843; ');
        await expect(undoDialog(page)).not.toContainText('2026-12-27T');
        await expect(page.locator('#handover-undo-do')).toHaveCount(0);
        await page.locator('#handover-undo-keep').click();
        await expect(undoDialog(page)).toHaveCount(0);
        expect(asked(b, 'POST device/handover/undo')).toHaveLength(0);
    });

    test('undone since: the Diary says it and offers it no more', async ({ page }) => {
        const l = samples().log as Rec;
        await setup(page, { bridge: { log: [{ ...l, at: '2026-12-27T09:00:00Z', accept: { ...l.accept as Rec, undone: true } }] } });
        await page.evaluate(() => (window.Strom.UI as unknown as { showOverviewDiary(): void }).showOverviewDiary());
        await page.locator('#research-overview').getByText('Other changes', { exact: true }).click();
        const row = page.locator('#research-overview li[data-head]').filter({ hasText: 'Accepted from: Karel Ukázkový' }).first();
        await expect(row).toContainText('undone');
        await expect(row.locator('.handover-diary-undo')).toHaveCount(0);
    });

    test('from the Diary; the change in the way is shown there', async ({ page }) => {
        const log = { ...samples().log as Rec, at: '2026-12-27T09:00:00Z' };
        const blocking = { head: '91ac77e0', at: '2026-12-27T09:12:00Z', what: ['P0007 13. 3. 1843'], text: ['Narození změněno: 13. 3. 1843'] };
        await setup(page, { bridge: { log: [log, blocking] } });
        await page.evaluate(() => (window.Strom.UI as unknown as { showOverviewDiary(): void }).showOverviewDiary());
        await page.locator('#research-overview').getByText('Other changes', { exact: true }).click();
        const row = page.locator('#research-overview li[data-head]').filter({ hasText: 'Accepted from: Karel Ukázkový · result 1' }).first();
        await expect(row).toBeVisible();
        await expect(row).toContainText('Accepting');
        await expect(row).toContainText('T0042');
        await row.locator('.handover-diary-undo').click();
        await page.locator('#handover-undo-show').click();
        await expect(undoDialog(page)).toHaveCount(0);
        await expect(page.locator('#research-overview li[data-head="91ac77e0"]').first()).toBeVisible();
    });
});

/** The research's tree with more lines of Jan (P0003), and with more records. */
const treeOf = (head: string, jan: string[] = [], records: string[] = []): string => {
    const lines = researchGed(head, records).split('\n');
    lines.splice(lines.indexOf('1 REFN P0003') + 2, 0, ...jan);
    return lines.join('\n');
};
const placeOf = (page: Page): Promise<string> => page.evaluate(() =>
    window.Strom.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === 'P0003')?.birthPlace ?? '');
/** The research's version loads: through its dialog when it asks. */
async function loads(page: Page, done: () => Promise<boolean>): Promise<void> {
    const load = page.locator('#research-load-modal');
    await expect.poll(async () => (await load.count()) > 0 || await done()).toBe(true);
    if (await load.count()) await load.locator('#research-load-ok').click();
    await expect.poll(done).toBe(true);
}

/** The version an accepted result was written in: Jan's birth, a search and the source, all from the other person. */
const marked = (head: string): string => {
    const from = (level: number): string[] => [`${level} _STROM_FROM Karel Ukázkový`, `${level + 1} _RESULT 1`, `${level + 1} _TASK T0042`];
    return treeOf(head, ['1 BIRT', '2 PLAC Horní Lhotka', '2 SOUR @S0001@', ...from(2),
        '1 _STROM_SEARCHED', '2 TITL Matrika Horní Lhotka', '2 DATE FROM 1840 TO 1860', '2 RESN none', ...from(2)])
        .replace('1 _STROM_READ research', ['1 _STROM_READ research', ...from(1)].join('\n'));
};
const stored = (page: Page): Promise<string> => page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()));

test.describe('The tree after it', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('what was accepted loads into the tree, and goes from it when undone', async ({ page }) => {
        const b = await setup(page, { fake: h => { h.samples.undoPreview = { ...h.samples.undoPreview as Rec, can: true, reasonCode: undefined, blocked: [] }; } });
        const accepted = (b.handover!.samples.accepted as Rec).head as string;
        const undone = (b.handover!.samples.undone as Rec).head as string;
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        expect(await placeOf(page)).toBe('');
        b.treeGed = marked(accepted);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        b.head = accepted;
        await loads(page, async () => await placeOf(page) === 'Horní Lhotka');
        expect(await stored(page)).toContain('Karel Ukázkový');
        await page.locator('#handover-accept-undo').click();
        b.treeGed = treeOf(undone);
        await page.locator('#handover-undo-do').click();
        await expect(undoDialog(page)).toHaveCount(0);
        b.head = undone;
        await loads(page, async () => await placeOf(page) === '');
        expect(await stored(page)).not.toContain('Karel Ukázkový');
        expect(b.posts).toEqual([]);
    });

    test('whom it came from: at the fact, its source and the search; nothing of it to send', async ({ page }) => {
        const b = await setup(page);
        const accepted = (b.handover!.samples.accepted as Rec).head as string;
        await dropResult(page);
        await expect(write(page)).toBeVisible();
        b.treeGed = marked(accepted);
        await write(page).click();
        await expect(dialog(page).locator('h2')).toHaveText('Result accepted');
        b.head = accepted;
        await loads(page, async () => await placeOf(page) === 'Horní Lhotka');
        await page.locator('#handover-accept-close').click();
        const jan = (): Promise<string> => page.evaluate(() => window.Strom.DataManager.getAllPersons().find((p: { refn?: string }) => p.refn === 'P0003')!.id as string);
        const card = async (): Promise<Locator> => {
            await page.evaluate(id => window.Strom.UI.showEditPersonModal(id as never), await jan());
            return page.locator('#person-modal');
        };
        const shut = (): Promise<void> => page.evaluate(() => (window.Strom.UI as unknown as { closeModal(): void }).closeModal());
        const birth = (await card()).locator('#events-list .event-row').first();
        await expect(birth.locator('.handed-from')).toHaveText('· from: Karel Ukázkový');
        await expect(page.locator('#birth-sources-chips .handed-from')).toHaveText('· from: Karel Ukázkový');
        await shut();
        await page.evaluate(id => (window.Strom.UI as unknown as { showPersonResearchDialog(id: string): void }).showPersonResearchDialog(id), await jan());
        await expect(page.locator('.person-research-searched .handed-from')).toHaveText('· from: Karel Ukázkový');
        await page.locator('#person-research-close').click();
        await page.evaluate(id => (window.Strom.UI as unknown as { showPersonSourcesDialog(id: string): void }).showPersonSourcesDialog(id), await jan());
        await expect(page.locator('#person-sources-list .handed-from')).toHaveText('· from: Karel Ukázkový');
        await page.keyboard.press('Escape');
        await poll(page);
        expect(b.posts).toEqual([]);
        expect(await page.evaluate(() => (window.Strom.UI as unknown as { researchSyncUnsentNow(): { dot: boolean } }).researchSyncUnsentNow().dot)).toBe(false);
    });
});

test.describe('What a result left to decide', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    const MARIE = (refn: string): string[] => [`0 @${refn}@ INDI`, '1 NAME Marie /Ukázková/', '1 SEX F', `1 REFN ${refn}`, '2 TYPE strom-research', '1 BIRT', '2 DATE 1846'];
    const HYPO = ['1 _STROM_HYPO H0012', '2 TITL Marie Ukázková: jedna osoba, nebo dvě?', '2 STAT open',
        '2 _VAR A', '3 TITL Dvě osoby', '2 _VAR B', '3 TITL Jedna osoba', '3 _LINK same', '4 _PERS @P0051@', '4 _PERS @P0030@'];
    const withQuestion = (): string => treeOf('aaaa1111bbbb', [], [...MARIE('P0051'), ...HYPO, ...MARIE('P0030')]);
    const FEATURES = ['status.parts', 'decide.here', 'hypothesis.decide.link', 'hypothesis.links', 'queue.state', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', 'task.handover', 'task.handover.device'];

    async function open(page: Page, known: boolean): Promise<{ b: FakeBridge; decide: Awaited<ReturnType<typeof decideRoute>> }> {
        const b = await setup(page, { paired: false, bridge: { features: FEATURES, waiting: samples().asks } as unknown as Partial<FakeBridge>, ged: known ? withQuestion() : undefined });
        // The research's file is the one loaded here: with another one the app asks "Load the research version?" after
        // a decision (its own tests below).
        if (known) b.treeGed = withQuestion();
        const decide = await decideRoute(page, b);
        await pairHere(page);
        await page.evaluate(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded' } })));
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await page.locator('#research-overview').getByRole('button', { name: /^Other/ }).click();
        return { b, decide };
    }
    const items = (page: Page): Locator => page.locator('#research-overview .research-overview__waiting-item');
    const question = (page: Page): Locator => items(page).filter({ hasText: 'Marie Ukázková' });
    const rest = (page: Page): Locator => items(page).filter({ hasText: 'Karel Ukázkový' });

    for (const [take, body] of [['same', { variant: 'B', was: 'open' }], ['other', { abandon: true, was: 'open' }]] as const) {
        test(`maybe the same person, decided here: ${take}`, async ({ page }) => {
            const { b, decide } = await open(page, true);
            await expect(question(page)).toHaveCount(1);
            await expect(question(page)).toContainText('added as a new person');
            await question(page).locator('button').first().click();
            // Nothing is decided by looking at it.
            expect(decide.asks).toEqual([]);
            decide.replies.push({ status: 200, body: { id: 'H0012', state: take === 'same' ? 'decided' : 'abandoned', ...(take === 'same' ? { variant: 'B' } : {}), head: 'cccc2222dddd', parent: 'aaaa1111bbbb' } });
            b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
            await page.locator(`[data-handover="${take}"]`).click();
            await expect.poll(() => decide.asks).toEqual([{ id: 'H0012', body }]);
            expect(decide.unsealed).toEqual([]);
            await expect(question(page)).toHaveCount(0);
            await expect(rest(page)).toHaveCount(1);
        });
    }

    /** The research has more than the decision: its version is asked about before it loads. */
    const newer = (b: FakeBridge): void => {
        b.head = 'cccc2222dddd';
        b.treeGed = treeOf('cccc2222dddd', [], [...MARIE('P0051'), '1 OCCU tkadlena', ...MARIE('P0030')]);
    };
    const loadAsk = (page: Page): Locator => page.getByRole('dialog').filter({ hasText: 'Load the research version?' });
    const occupations = (page: Page): Promise<number> => page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()).split('tkadlena').length - 1);

    for (const elsewhere of [false, true]) {
        test(`${elsewhere ? 'decided elsewhere' : 'decided here'}, the version asked about and not answered yet: the item and its count go at once, the version can still be loaded`, async ({ page }) => {
            const { b, decide } = await open(page, true);
            const other = page.locator('#research-overview').getByRole('button', { name: /^Other/ });
            const menuCount = (): Promise<number> => page.evaluate(() => (window.Strom.UI as unknown as { researchWaitingCount(): number }).researchWaitingCount());
            await expect(other).toContainText('2');
            expect(await menuCount()).toBe(2);
            await question(page).locator('button').first().click();
            decide.replies.push(elsewhere
                ? { status: 409, body: { error: 'decided', code: 'hypothesis.decided', state: 'decided', head: 'cccc2222dddd' } }
                : { status: 200, body: { id: 'H0012', state: 'decided', variant: 'B', head: 'cccc2222dddd', parent: 'aaaa1111bbbb' } });
            newer(b);
            b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
            // A busy research: its next state does not come while the version is asked about.
            const held = /\/status(\/|\?|$)/;
            await page.route(held, () => { /* no answer */ });
            await page.locator('[data-handover="same"]').click();
            await expect(loadAsk(page)).toBeVisible();
            await expect(question(page)).toHaveCount(0);
            await expect(rest(page)).toHaveCount(1);
            await expect(other).not.toContainText('2');
            await expect(page.locator('#research-overview').getByRole('button', { name: 'Awaiting action · 1', exact: true })).toBeVisible();
            expect(await menuCount()).toBe(1);
            await expect(loadAsk(page)).toBeVisible();
            // Closed with no answer: nothing loaded, the item stays gone, the version is offered as any newer one.
            await page.keyboard.press('Escape');
            await expect(loadAsk(page)).toHaveCount(0);
            await page.unroute(held);
            await poll(page);
            await expect(question(page)).toHaveCount(0);
            expect(await occupations(page)).toBe(0);
            await page.evaluate(() => { void (window.Strom.UI as unknown as { researchLoadNewer(): Promise<void> }).researchLoadNewer(); });
            await loadAsk(page).locator('.buttons .primary').click();
            await expect.poll(() => occupations(page)).toBe(1);
            expect(decide.asks).toHaveLength(1);
        });
    }

    test('refused by the research: the item stays with its reason, no version asked about', async ({ page }) => {
        const { b, decide } = await open(page, true);
        await question(page).locator('button').first().click();
        decide.replies.push({ status: 409, body: { error: 'The hypothesis has no such version.', code: 'refused' } });
        newer(b);
        await page.locator('[data-handover="same"]').click();
        await expect(page.locator('.toast').filter({ hasText: 'no such version' }).first()).toBeVisible();
        await expect(question(page)).toHaveCount(1);
        await expect(loadAsk(page)).toHaveCount(0);
        await expect(page.locator('[data-handover="same"]')).not.toHaveAttribute('aria-disabled', 'true');
    });

    test('the rest of a result whose file is gone: the file is asked for, no plan offered', async ({ page }) => {
        const { b } = await open(page, false);
        const { file: _gone, ...left } = (samples().asks as Rec[])[1]!;
        b.waiting = [left] as unknown as FakeBridge['waiting'];
        await poll(page);
        await expect(items(page)).toHaveCount(1);
        await rest(page).locator('button').first().click();
        const go = page.locator('[data-handover="left"]');
        await expect(go).toHaveText('Open the result file…');
        await go.click();
        await expect(page.locator('#handover-accept-modal')).toHaveCount(0);
        expect(b.handover!.asked.filter(a => a.route.includes('/plan'))).toEqual([]);
    });

    test('the question decided meanwhile elsewhere: said, it goes, nothing more is written', async ({ page }) => {
        const { b, decide } = await open(page, true);
        await question(page).locator('button').first().click();
        decide.replies.push({ status: 409, body: { error: 'decided', code: 'hypothesis.decided', state: 'decided', head: 'aaaa1111bbbb' } });
        b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
        await page.locator('[data-handover="other"]').click();
        await expect(page.locator('.toast').filter({ hasText: 'This was decided elsewhere already.' }).first()).toBeVisible();
        await expect(question(page)).toHaveCount(0);
        await expect(rest(page)).toHaveCount(1);
        expect(decide.asks).toHaveLength(1);
    });

    for (const written of [false, true]) {
        test(`the connection lost at the question, ${written ? 'written all the same: it goes with the next state' : 'nothing written: it stays and can be decided again'}`, async ({ page }) => {
            const { b, decide } = await open(page, true);
            await question(page).locator('button').first().click();
            if (written) b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
            decide.replies.push({ status: 0, abort: true });
            await page.locator('[data-handover="other"]').click();
            await expect(page.locator('.toast').filter({ hasText: 'is not known yet' }).first()).toBeVisible();
            expect(decide.asks).toHaveLength(1);
            await expect(page.locator('.toast').filter({ hasText: written ? 'the decision is written' : 'Nothing was written' }).first()).toBeAttached({ timeout: 20_000 });
            if (written) {
                await expect(question(page)).toHaveCount(0);
                return;
            }
            await expect(question(page)).toHaveCount(1);
            await expect(page.locator('[data-handover="other"]')).not.toHaveAttribute('aria-disabled', 'true');
            decide.replies.push({ status: 200, body: { id: 'H0012', state: 'abandoned', head: 'cccc2222dddd', parent: 'aaaa1111bbbb' } });
            b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
            await page.locator('[data-handover="other"]').click();
            await expect(question(page)).toHaveCount(0);
            expect(decide.asks).toHaveLength(2);
        });
    }

    test('decided from the overview in its own window: the main window writes it, the item goes from both', async ({ page }) => {
        const { b, decide } = await open(page, true);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const other = popup.locator('#research-overview').getByRole('button', { name: /^Other/ });
        if (await question(popup).count() === 0) await other.click();
        await question(popup).locator('button').first().click();
        await expect(popup.locator('[data-handover="same"]')).toBeVisible();
        expect(decide.asks).toEqual([]);
        decide.replies.push({ status: 200, body: { id: 'H0012', state: 'decided', variant: 'B', head: 'cccc2222dddd', parent: 'aaaa1111bbbb' } });
        b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
        await popup.locator('[data-handover="same"]').click();
        await expect.poll(() => decide.asks).toEqual([{ id: 'H0012', body: { variant: 'B', was: 'open' } }]);
        expect(decide.unsealed).toEqual([]);
        await expect(question(popup)).toHaveCount(0);
        await expect(rest(popup)).toHaveCount(1);
        // The rest of the result opens its overview in the main window.
        const file = (samples().asks as Rec[])[1]!.file as string;
        b.handover!.files[file] = { ...samples().file as Rec, file };
        await rest(popup).locator('button').first().click();
        await popup.locator('[data-handover="left"]').click();
        await expect(write(page)).toBeVisible();
        expect(accepts(b)).toEqual([]);
    });

    test('decided from its own window with the main overview closed, the version not answered yet: the item goes there at once', async ({ page }) => {
        const { b, decide } = await open(page, true);
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        if (await question(popup).count() === 0) await popup.locator('#research-overview').getByRole('button', { name: /^Other/ }).click();
        await question(popup).locator('button').first().click();
        await page.evaluate(() => (window.Strom.UI as unknown as { closeResearchOverview(): void }).closeResearchOverview());
        await expect(page.locator('#research-overview')).toBeHidden();
        await expect(popup.locator('[data-handover="same"]')).toBeVisible();
        decide.replies.push({ status: 200, body: { id: 'H0012', state: 'decided', variant: 'B', head: 'cccc2222dddd', parent: 'aaaa1111bbbb' } });
        newer(b);
        b.waiting = [(samples().asks as unknown[])[1]] as FakeBridge['waiting'];
        await page.route(/\/status(\/|\?|$)/, () => { /* no answer */ });
        // The decision itself tells the window: the regular refresh of the main window, which would too a while later, is off.
        await page.evaluate(() => { (window.Strom.UI as unknown as { refreshResearchSyncUi(): void }).refreshResearchSyncUi = () => { /* off */ }; });
        await popup.locator('[data-handover="same"]').click();
        await expect(loadAsk(page)).toBeVisible();
        await expect(question(popup)).toHaveCount(0);
        await expect(rest(popup)).toHaveCount(1);
    });

    test('the tree does not know which version joins them: nothing is guessed, the version is offered', async ({ page }) => {
        const { decide } = await open(page, false);
        await question(page).locator('button').first().click();
        await page.locator('[data-handover="same"]').click();
        await expect(page.locator('.toast').filter({ hasText: 'needs the research' }).first()).toBeVisible();
        expect(decide.asks).toEqual([]);
        await expect(question(page)).toHaveCount(1);
    });

    test('the rest of a result: its overview, or the file asked for', async ({ page }) => {
        const { b } = await open(page, true);
        const file = (samples().asks as Rec[])[1]!.file as string;
        b.handover!.files[file] = { ...samples().file as Rec, file };
        await rest(page).locator('button').first().click();
        await page.locator('[data-handover="left"]').click();
        await expect(write(page)).toBeVisible();
        expect(b.handover!.asked.map(x => x.route).join(' ')).toContain(file);
        expect(accepts(b)).toEqual([]);
    });
});
