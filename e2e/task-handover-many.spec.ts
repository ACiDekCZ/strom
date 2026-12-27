import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, type FakeBridge } from './research-bridge.js';
import { CAPS } from './live-directions-bridge.js';
import { handoverFake } from '../src/__tests__/helpers/handover-fake';

/**
 * Several tasks in one file (spec 201 U9): from the picked tasks of the queue and from a whole line to one file, one
 * that cannot go, one about somebody who may be living, a change meanwhile, and the file handed over in Waiting.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec => JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const QUEUE = [
    { id: 'T0045', text: 'Find the marriage of Josef Vzorný and Marie Ukázková', state: 'next', pos: 1, research: 'G0001' },
    { id: 'T0046', text: 'Read the census of Lhotka 1880', state: 'next', pos: 2, research: 'G0001' },
    { id: 'T0047', text: 'Find the death of Marie Ukázková', state: 'next', pos: 3, research: 'G0001' },
];
const FILE = '3c1f7a90-88d2-4c55-9a0e-6b1d2e4f7a11';
const LINE = { id: 'G0001', name: 'Vzorní of Lhotka, the oldest line', direction: 'ancestors', focus: 'P0012', state: 'active', tasks: 3, waiting: 0, order: 1 };

interface Setup { many?: boolean; tasks?: (t: Rec[]) => void; handed?: boolean; remind?: boolean; queue?: Rec[]; queueMore?: number }

async function setup(page: Page, o: Setup = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const s = samples();
    const many = s.previewMany as Rec;
    many.tasks = QUEUE.map(q => ({ id: q.id, what: q.text, bytes: 6291456, can: true }));
    o.tasks?.(many.tasks as Rec[]);
    const h = handoverFake(s);
    h.status = { ...h.status, jobs: [] };
    h.byTask = true;
    if (o.handed) h.groups = { [FILE]: ['T0051', 'T0052', 'T0053'] };
    const waiting = !o.handed ? [] : ['T0051', 'T0052', 'T0053'].map((id, i) => ({
        id, what: `Find the baptism of Josef Vzorný ${i + 1}`, kind: 'handed', phase: 'sent', actions: [],
        handed: {
            to: 'Karel Ukázkový', kind: 'person', since: o.remind ? '2026-11-20' : '2026-12-24', results: 0, remind: !!o.remind, handover: FILE,
            whatOut: `Find the baptism ${i + 1}`, fromName: 'Vzorní', group: { tasks: 4, returned: 1 },
        },
    }));
    const queue = o.queue ?? QUEUE;
    const b = await fakeBridge(page, {
        features: ['status.parts', 'decide.here', 'queue.state', 'queue.bulk', 'waiting.groups', 'waiting.kind', 'task.handover', 'task.handover.device', ...(o.many === false ? [] : ['task.handover.many'])],
        links: ['send', 'open', 'live', 'app', 'setup', 'book', 'task'],
        statusExtra: { queue, queueMore: o.queueMore ?? 0, researches: [LINE], caps: CAPS }, waiting: waiting as never, handover: h,
    });
    await page.addInitScript(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded', queue: 'expanded', directions: 'expanded' } })));
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    await pairHere(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview .live-queue-row').first()).toBeVisible();
    return b;
}

const dialog = (page: Page): Locator => page.locator('#handover-modal');
const give = (page: Page): Locator => page.locator('#research-overview [data-focus-key="queue-bulk:handover"]');
async function pick(page: Page, ids: string[]): Promise<void> {
    await page.locator('#research-overview [data-focus-key="queue-pick"]').first().click();
    for (const id of ids) await page.locator(`#research-overview .live-queue-row[data-task="${id}"] input[type="checkbox"]`).check();
}
async function toStep2(page: Page): Promise<void> {
    await page.locator('#handover-name').fill('Karel Ukázkový');
    await page.locator('#handover-next').click();
    await expect(page.locator('#handover-tasks')).toBeVisible();
}
const lineMenu = async (page: Page): Promise<Locator> => {
    await page.locator('#research-overview .research-direction__more[data-direction="G0001"]').first().click();
    return page.locator('#live-direction-menu');
};
const ready = (page: Page): Promise<void> => expect(page.locator('#handover-create')).not.toHaveAttribute('aria-disabled', 'true');
const doneOf = (b: FakeBridge, action: string): Rec[] => (b.handover!.done as { action: string; body: Rec }[]).filter(d => d.action === action).map(d => d.body);

test.describe('Handing several tasks over in one file', () => {
    test('three picked tasks: one file and one text for its recipient, with no name of a task that did not leave', async ({ page }) => {
        const b = await setup(page);
        await pick(page, ['T0045', 'T0046', 'T0047']);
        await expect(give(page)).toHaveText('Hand over… (3)');
        await give(page).click();
        await toStep2(page);
        await expect(page.locator('#handover-tasks li[data-task]')).toHaveCount(3);
        await ready(page);
        await page.locator('#handover-create').click();
        const letter = page.locator('#handover-letter');
        await expect(letter).toBeVisible({ timeout: 15_000 });
        const text = await letter.inputValue();
        for (const q of QUEUE) {
            expect(text).toContain(q.id);
            expect(text).not.toContain(q.text);
        }
        const sent = doneOf(b, 'hand');
        expect(sent).toHaveLength(1);
        expect(sent[0].tasks).toEqual(['T0045', 'T0046', 'T0047']);
        expect(sent[0].aboutLiving ?? []).toEqual([]);
    });

    test('a whole line: asked for by the line, handed over by its tasks', async ({ page }) => {
        const b = await setup(page);
        const menu = await lineMenu(page);
        const item = menu.locator('[data-do="handover"]');
        await expect(item).toContainText('(3)');
        await item.click();
        await toStep2(page);
        await ready(page);
        expect(b.handover!.asked.some(a => a.route === 'GET handover/preview' && a.query.includes('line=G0001'))).toBe(true);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        expect(doneOf(b, 'hand')[0].tasks).toEqual(['T0045', 'T0046', 'T0047']);
    });

    test('one task cannot go: said why and left out, the others go', async ({ page }) => {
        const b = await setup(page, { tasks: t => { Object.assign(t[2], { can: false, code: 'task.hand-state.doing' }); } });
        await pick(page, ['T0045', 'T0046', 'T0047']);
        await give(page).click();
        await toStep2(page);
        await expect(page.locator('#handover-modal li[data-task="T0047"]')).toHaveClass(/is-out/);
        await ready(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        expect(doneOf(b, 'hand')[0].tasks).toEqual(['T0045', 'T0046']);
        expect(await page.locator('#handover-letter').inputValue()).not.toContain('T0047');
    });

    test('a task about somebody who may be living goes only confirmed, by its number', async ({ page }) => {
        const b = await setup(page, { tasks: t => { t[0].about = ['P0021']; } });
        await pick(page, ['T0045', 'T0046']);
        await give(page).click();
        await toStep2(page);
        const row = page.locator('#handover-modal li[data-task="T0045"]');
        await expect(row).toContainText('Alena Vzorná');
        const box = page.locator('#handover-living-T0045');
        await expect(box).not.toBeChecked();
        await box.check();
        await ready(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        const sent = doneOf(b, 'hand')[0];
        expect(sent.tasks).toEqual(['T0045', 'T0046']);
        expect(sent.aboutLiving).toEqual(['T0045']);
        expect(await page.locator('#handover-letter').inputValue()).not.toContain('Alena');
    });

    test('left unconfirmed, the task about somebody who may be living stays here', async ({ page }) => {
        const b = await setup(page, { tasks: t => { t[0].about = ['P0021']; } });
        await pick(page, ['T0045', 'T0046']);
        await give(page).click();
        await toStep2(page);
        await ready(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        const sent = doneOf(b, 'hand')[0];
        expect(sent.tasks).toEqual(['T0046']);
        expect(sent.aboutLiving ?? []).toEqual([]);
    });

    test('changed meanwhile: nothing is made, what goes now is shown and only that goes', async ({ page }) => {
        const b = await setup(page);
        await pick(page, ['T0045', 'T0046', 'T0047']);
        await give(page).click();
        await toStep2(page);
        await ready(page);
        const tasks = (b.handover!.samples.previewMany as Rec).tasks as Rec[];
        Object.assign(tasks[1], { can: false, code: 'task.hand-state.doing' });
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-modal li[data-task="T0046"]')).toHaveClass(/is-out/);
        expect(doneOf(b, 'hand')).toHaveLength(0);
        await ready(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        expect(doneOf(b, 'hand')[0].tasks).toEqual(['T0045', 'T0047']);
    });

    test('an older research: nothing of several tasks is offered', async ({ page }) => {
        await setup(page, { many: false });
        const menu = await lineMenu(page);
        await expect(menu.locator('[data-do="edit"]')).toBeVisible();
        await expect(menu.locator('[data-do="handover"]')).toHaveCount(0);
        await page.locator('#research-overview .research-direction__more[data-direction="G0001"]').click();
        await pick(page, ['T0045', 'T0046']);
        await expect(page.locator('#research-overview .queue-bulk-act').first()).toBeVisible();
        await expect(give(page)).toHaveCount(0);
    });
});
