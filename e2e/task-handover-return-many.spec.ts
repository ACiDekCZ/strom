import { readFileSync } from 'node:fs';
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, type FakeBridge } from './research-bridge.js';
import { CAPS } from './live-directions-bridge.js';
import { handoverFake, wayAtRecipient, wayResult, type HandoverWay } from '../src/__tests__/helpers/handover-fake';
import { buildZip } from '../src/zip';

/**
 * Several tasks of one file on their way back (spec 201 U9): the recipient returns the finished ones first and the rest
 * later, the one who handed them over accepts each result by one agreement, the second one only with what it adds, and
 * an acceptance is undone whole. Two researches, each with its own bridge, share one handover.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec => JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const TASKS = [
    { id: 'T0045', text: 'Find the marriage of Josef Vzorný and Marie Ukázková' },
    { id: 'T0046', text: 'Read the census of Lhotka 1880' },
    { id: 'T0047', text: 'Find the death of Marie Ukázková' },
];
const FEATURES = ['status.parts', 'decide.here', 'queue.state', 'queue.bulk', 'waiting.groups', 'waiting.kind', 'work.link', 'work.tasks', 'task.handover', 'task.handover.device', 'task.handover.many'];
const way = (over: Partial<HandoverWay> = {}): HandoverWay => ({
    tasks: TASKS.map((t, i) => ({ id: t.id, what: `${t.text} (as sent)`, done: i < 2, left: i < 2 ? undefined : 'The register 1910 is missing.' })), results: [], accepted: [], ...over,
});
const backAlready = (): Partial<HandoverWay> => ({ results: [{ n: 1, tasks: [{ id: 'T0045', done: true }, { id: 'T0046', done: true }] }] });

const enc = new TextEncoder();
const RESULT_FILE = [...buildZip([
    { path: 'README.txt', data: enc.encode('Strom') },
    { path: 'strom-task.json', data: enc.encode(JSON.stringify({ kind: 'strom-task-result', format: 1, minFormat: 1, needs: [] })) },
], new Date('2026-12-26T10:00:00'))];
/** The bytes differ by the result, as the files do. */
async function dropResult(page: Page, n: number): Promise<void> {
    const dataTransfer = await page.evaluateHandle(({ bytes, n }) => {
        const dt = new DataTransfer();
        dt.items.add(new File([new Uint8Array(bytes)], `Lhotka result ${n}.zip`, { type: 'application/zip' }));
        return dt;
    }, { bytes: RESULT_FILE, n });
    for (const type of ['dragenter', 'dragover', 'drop']) await page.dispatchEvent('#tree-container', type, { dataTransfer });
}

async function open(page: Page, w: HandoverWay, side: 'gives' | 'does', many = true): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const s = samples();
    (s.previewMany as Rec).tasks = TASKS.map(t => ({ id: t.id, what: t.text, bytes: 6291456, can: true }));
    const h = handoverFake(s, { way: w });
    h.status = side === 'does' ? wayAtRecipient(w) : { handed: [], jobs: [] };
    const b = await fakeBridge(page, {
        features: many ? FEATURES : FEATURES.filter(f => f !== 'task.handover.many'), links: ['send', 'open', 'live', 'app', 'setup', 'book', 'work', 'task'],
        statusExtra: { queue: TASKS.map((t, i) => ({ ...t, state: 'next', pos: i + 1 })), queueMore: 0, caps: CAPS }, handover: h,
    });
    await page.addInitScript(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded', queue: 'expanded' } })));
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    await pairHere(page);
    return b;
}
async function other(browser: Browser, page: Page, baseURL: string | undefined): Promise<Page> {
    const context = await browser.newContext({ baseURL, locale: 'en-US', viewport: page.viewportSize() });
    return context.newPage();
}
const overview = async (page: Page): Promise<void> => {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview')).toBeVisible();
};
const section = (page: Page): Locator => page.locator('#ov-sec-task-from');
const back = (page: Page): Locator => page.locator('#handover-return-modal');
const accept = (page: Page): Locator => page.locator('#handover-accept-modal');
const part = (page: Page, key: string): Locator => accept(page).locator(`.handover-part[data-part="${key}"]`);
const make = (page: Page): Locator => page.locator('#handover-return-do');
const doneOf = (b: FakeBridge, action: string): Rec[] => (b.handover!.done as { action: string; body: Rec }[]).filter(d => d.action === action).map(d => d.body);
const fits = (l: Locator): Promise<boolean> => l.evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('*')].every(e =>
    getComputedStyle(e).overflowX !== 'visible' && e !== el && !/auto|scroll/.test(getComputedStyle(e).overflowX) ? true : e.scrollWidth <= e.clientWidth + 1 || getComputedStyle(e).display === 'inline'));

test.describe('Several tasks on their way back', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('three handed over, two returned and accepted, the last one returned and accepted alone, its acceptance undone', async ({ page, browser, baseURL }) => {
        test.setTimeout(120_000);
        const w = way();
        const giver = page;
        const g = await open(giver, w, 'gives');
        await overview(giver);
        await giver.locator('#research-overview [data-focus-key="queue-pick"]').first().click();
        for (const t of TASKS) await giver.locator(`#research-overview .live-queue-row[data-task="${t.id}"] input[type="checkbox"]`).check();
        await giver.locator('#research-overview [data-focus-key="queue-bulk:handover"]').click();
        await giver.locator('#handover-name').fill('Karel Ukázkový');
        await giver.locator('#handover-next').click();
        await expect(giver.locator('#handover-create')).not.toHaveAttribute('aria-disabled', 'true');
        await giver.locator('#handover-create').click();
        await expect(giver.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        // Named as they left, before any status says so.
        await expect(giver.locator('#handover-letter')).toHaveValue(/Read the census of Lhotka 1880 \(as sent\)/);
        expect(doneOf(g, 'hand')[0].tasks).toEqual(TASKS.map(t => t.id));
        await giver.keyboard.press('Escape');

        // The recipient: two are finished and go now.
        const doer = await other(browser, page, baseURL);
        const d = await open(doer, w, 'does');
        await overview(doer);
        await expect(section(doer).locator('.handover-tasks li')).toHaveCount(3);
        await section(doer).locator('[data-action="handover-return"]').click();
        await expect(doer.locator('#handover-return-T0045')).toBeChecked();
        await expect(doer.locator('#handover-return-T0046')).toBeChecked();
        await expect(doer.locator('#handover-return-T0047')).not.toBeChecked();
        await expect(doer.locator('#handover-return-rest')).toContainText('result 2');
        await expect(make(doer)).not.toHaveAttribute('aria-disabled', 'true');
        // The agent's words of each task go in the file: they are seen before.
        await expect(back(doer).locator('.handover-return-summaries li')).toHaveText(['T0045 “Shrnutí úkolu T0045”', 'T0046 “Shrnutí úkolu T0046”']);
        await make(doer).click();
        await expect(back(doer).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
        const letter = await doer.locator('#handover-return-letter').inputValue();
        expect(letter).toContain('(as sent)');
        expect(letter).not.toContain('Find the death');
        expect(doneOf(d, 'return')[0].tasks).toEqual([{ id: 'T0045', done: true }, { id: 'T0046', done: true }]);
        await doer.keyboard.press('Escape');

        // Accepted by one agreement: each task has its part, what they share is there once.
        await dropResult(giver, 1);
        await expect(accept(giver).locator('.handover-sub')).toContainText('result 1 from: Karel Ukázkový');
        await expect(accept(giver).locator('#handover-accept-lead')).toContainText('Finished tasks: 2.');
        await expect(accept(giver).locator('.handover-part')).toHaveCount(3);
        await expect(part(giver, 'shared')).toContainText('Shared by both tasks');
        await expect(accept(giver).locator('#handover-accept-do')).toHaveCount(1);
        await part(giver, 'T0046').locator('.handover-changes input[type="checkbox"], input[type="checkbox"]').first().check();
        await giver.locator('#handover-accept-do').click();
        await expect(accept(giver)).toContainText('Task T0045 is done.');
        await expect(accept(giver)).toContainText('Task T0046 is done.');
        expect(doneOf(g, 'accept')).toEqual([expect.objectContaining({ take: ['cccc00000046'] })]);
        await giver.keyboard.press('Escape');

        // The rest, later, and not finished: the word of the person.
        await poll(doer);
        await expect(section(doer).locator('.handover-tasks')).toContainText('returned in result 1');
        await section(doer).locator('[data-action="handover-return"]').click();
        await expect(doer.locator('#handover-return-T0047')).toBeVisible();
        if (!await doer.locator('#handover-return-T0047').isChecked()) await doer.locator('#handover-return-T0047').check();
        await expect(doer.locator('#handover-return-T0045')).toHaveCount(0);
        await expect(make(doer)).not.toHaveAttribute('aria-disabled', 'true');
        await make(doer).click();
        await expect(back(doer).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
        expect(doneOf(d, 'return')[1].tasks).toEqual([{ id: 'T0047', done: false, left: 'The register 1910 is missing.' }]);

        // Only what it adds; the two accepted before are not asked about.
        await dropResult(giver, 2);
        await expect(accept(giver).locator('.handover-sub')).toHaveText('T0047 · result 2 from: Karel Ukázkový · 1 of 3 tasks');
        await expect(accept(giver).locator('#handover-accept-lead')).toContainText('Unfinished tasks: 1.');
        await expect(accept(giver).locator('.handover-part')).toHaveCount(1);
        await expect(part(giver, 'T0047')).toBeVisible();
        await giver.locator('#handover-accept-do').click();
        await expect(giver.locator('#handover-accept-undo')).toBeVisible();
        expect(w.accepted).toEqual([1, 2]);
        await giver.locator('#handover-accept-undo').click();
        const undo = giver.locator('#handover-undo-modal');
        // Only what this result returned; the two accepted before are not named.
        await expect(undo).toContainText('Task T0047 goes back to Handed over.');
        await expect(undo).not.toContainText(/T004[56]/);
        await giver.locator('#handover-undo-do').click();
        await expect(undo).toHaveCount(0);
        // Those accepted with the first result stay done: only the last one is handed over again.
        await expect(giver.locator('.toast').filter({ hasText: 'Task T0047 is handed over again.' }).first()).toBeAttached();
        expect(doneOf(g, 'undo')).toEqual([expect.objectContaining({ result: wayResult(2) })]);
        expect(w.accepted).toEqual([1]);
        await doer.context().close();
    });

    test('the acceptance of two tasks is undone whole: both are named before and after', async ({ page }) => {
        const b = await open(page, way(backAlready()), 'gives');
        await dropResult(page, 1);
        await page.locator('#handover-accept-do').click();
        await page.locator('#handover-accept-undo').click();
        const undo = page.locator('#handover-undo-modal');
        await expect(undo.locator('.handover-sub')).toContainText('2 tasks');
        await expect(undo).toContainText('All tasks of the result are undone together: T0045, T0046.');
        await expect(undo).toContainText('Only the tasks not accepted with an earlier result go back');
        await page.locator('#handover-undo-do').click();
        await expect(page.locator('.toast').filter({ hasText: 'Tasks T0045, T0046 are handed over again.' }).first()).toBeAttached();
        expect(doneOf(b, 'undo')).toHaveLength(1);
    });

    test('how a task stands is the word of the person; without what is left it does not go', async ({ page }) => {
        const b = await open(page, way(), 'does');
        await overview(page);
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(make(page)).not.toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-return-T0046-unfinished').click();
        await expect(make(page)).toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-return-T0046-left').fill('The second house is missing.');
        await expect(make(page)).not.toHaveAttribute('aria-disabled', 'true');
        // Another choice asks the research anew; what was said stays.
        await page.locator('#handover-return-T0045').uncheck();
        await expect(page.locator('#handover-return-T0046-left')).toHaveValue('The second house is missing.');
        await expect(make(page)).not.toHaveAttribute('aria-disabled', 'true');
        await make(page).click();
        await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
        expect(doneOf(b, 'return')[0].tasks).toEqual([{ id: 'T0046', done: false, left: 'The second house is missing.' }]);
    });

    test('a research without several tasks: the section and the dialog of one', async ({ page }) => {
        await open(page, way(), 'does', false);
        await overview(page);
        await expect(section(page).locator('.handover-tasks')).toHaveCount(0);
        await section(page).locator('[data-action="handover-return"]').click();
        await expect(page.locator('#handover-return-done')).toBeVisible();
        await expect(page.locator('#handover-return-tasks')).toHaveCount(0);
    });
});

for (const width of [390, 1024, 1440]) {
    test.describe(`German, ${width} px`, () => {
        test.use({ locale: 'de-DE', viewport: { width, height: 900 } });
        test('nothing runs over', async ({ page }) => {
            const w = way();
            await open(page, w, 'does');
            await overview(page);
            expect(await fits(section(page))).toBe(true);
            if (width < 641) {
                // A phone does not make a file; a result is accepted there.
                await expect(section(page).locator('[data-action="handover-return"]')).toHaveAttribute('aria-disabled', 'true');
                w.results.push({ n: 1, tasks: [{ id: 'T0045', done: true }, { id: 'T0046', done: true }] });
                await page.evaluate(() => window.Strom.UI.closeResearchOverview?.());
            } else {
                await section(page).locator('[data-action="handover-return"]').click();
                await page.locator('#handover-return-T0047').check();
                await expect(make(page)).not.toHaveAttribute('aria-disabled', 'true');
                expect(await fits(back(page))).toBe(true);
                // The tick, the name and how it stands do not touch.
                expect(await back(page).locator('label.handover-task-line').first().evaluate(l => {
                    const [tick, name, state] = [...l.children].map(e => e.getBoundingClientRect());
                    return name!.left - tick!.right >= 8 && (state!.left - name!.right >= 8 || state!.top >= name!.bottom);
                })).toBe(true);
                await make(page).click();
                await expect(back(page).locator('.handover-file-name')).toBeVisible({ timeout: 15_000 });
                expect(await fits(back(page))).toBe(true);
                await page.keyboard.press('Escape');
            }
            await dropResult(page, 1);
            await expect(part(page, 'shared')).toBeVisible();
            expect(await fits(accept(page))).toBe(true);
        });
    });
}
