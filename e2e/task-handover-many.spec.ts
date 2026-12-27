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

interface Setup { many?: boolean; tasks?: (t: Rec[]) => void; handed?: boolean; to?: string; remind?: boolean; queue?: Rec[]; queueMore?: number }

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
        id, what: `Find the baptism of Josef Vzorný ${i + 1}`, kind: 'handed', section: 'other', group: { key: 'handed', name: 'Handed over', kind: 'other' }, phase: 'sent', actions: [],
        handed: {
            to: o.to ?? 'Karel Ukázkový', kind: 'person', since: o.remind ? '2026-11-20' : '2026-12-24', results: 0, remind: !!o.remind, handover: FILE,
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
    // What was handed over waits for a reply: its part of the list and its group are folded at first.
    if (o.handed) {
        for (const name of [/^\W*(Awaiting a reply|To do) · 3/, /^\W*(Handed over|Other) · 3/]) {
            const fold = page.locator('#research-overview').getByRole('button', { name });
            if (await fold.getAttribute('aria-expanded') !== 'true') await fold.click();
        }
    }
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
            // Named as they left in the file, never as the queue names them here.
            expect(text).toContain(`${q.text} (as sent)`);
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

    const row = (page: Page): Locator => page.locator('#research-overview .research-overview__waiting-item').filter({ hasText: 'Karel Ukázkový' });
    const openRow = async (page: Page): Promise<Locator> => {
        await expect(row(page)).toHaveCount(1);
        await row(page).locator('.research-overview__waiting-row').click();
        return row(page).locator('.handover-detail');
    };
    const letterCopied = (page: Page): Promise<string> => page.evaluate(() => (window as unknown as { copied: string }).copied);

    test('a file handed over: one row, how many came back, each task under it', async ({ page }) => {
        await setup(page, { handed: true });
        await expect(row(page)).toHaveCount(1);
        await expect(row(page)).toContainText('4 tasks for: Karel Ukázkový');
        await expect(row(page)).toContainText('1 of 4 returned');
        const detail = await openRow(page);
        await expect(detail.locator('li[data-task]')).toHaveCount(3);
        await expect(detail).toContainText('Accepted and no longer listed here: 1 task');
        // In the queue each stays by itself, and says that it is one of a file.
        await expect(page.locator('#research-overview .live-queue-row--handed')).toHaveCount(3);
        await expect(page.locator('#research-overview .live-queue-row--handed').first()).toContainText('4 tasks in the file');
    });

    test('a part taken back: only that task is named, the file and its detail stay', async ({ page }) => {
        const b = await setup(page, { handed: true });
        const detail = await openRow(page);
        await detail.locator('#handover-back-T0051').click();
        const back = page.locator('#handover-back-modal');
        await expect(back.getByRole('radio')).toHaveCount(2);
        await expect(page.locator('#handover-back-one-T0051')).toBeChecked();
        await expect(back).toContainText('Accepted tasks (1) stay as they are.');
        b.waiting = (b.waiting as unknown as Rec[]).filter(w => w.id !== 'T0051') as never;
        await back.locator('#handover-take-back').click();
        await expect(back).toHaveCount(0);
        expect(doneOf(b, 'take-back')).toEqual([expect.objectContaining({ handover: FILE, tasks: ['T0051'] })]);
        await poll(page);
        await expect(row(page).locator('.handover-detail li[data-task]')).toHaveCount(2);
    });

    test('all taken back: every task without a result is named', async ({ page }) => {
        const b = await setup(page, { handed: true });
        const detail = await openRow(page);
        await detail.locator('[data-handover="take-back"]').click();
        const back = page.locator('#handover-back-modal');
        await expect(page.locator('#handover-back-all')).toBeChecked();
        await expect(back.locator('#handover-take-back')).toHaveText('Take back 3 tasks');
        b.waiting = [] as never;
        await back.locator('#handover-take-back').click();
        await expect(back).toHaveCount(0);
        expect(doneOf(b, 'take-back')[0].tasks).toEqual(['T0051', 'T0052', 'T0053']);
        await poll(page);
        await expect(row(page)).toHaveCount(0);
    });

    test('after 30 days one reminder for the file, with no full name of a task', async ({ page }) => {
        await page.addInitScript(() => {
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { (window as unknown as { copied: string }).copied = t; } } });
        });
        await setup(page, { handed: true, remind: true });
        const detail = await openRow(page);
        await expect(detail.locator('[data-handover="remind"]')).toHaveCount(1);
        await detail.locator('[data-handover="remind"]').click();
        await expect.poll(() => letterCopied(page)).toContain('Find the baptism 2');
        expect(await letterCopied(page)).not.toContain('Josef Vzorný');
    });

    for (const theme of ['light', 'dark'] as const) {
        for (const width of [1440, 1024, 390]) {
            test(`German, ${width} px, ${theme}: nothing runs over`, async ({ page }) => {
                const TO = 'Maxmilián Vymyšlený-Pomněnkový';
                await setup(page, { handed: true, remind: true, to: TO });
                await page.setViewportSize({ width, height: 900 });
                await page.evaluate(t => {
                    window.Strom.SettingsManager.setTheme(t);
                    window.Strom.UI.setLanguage('de' as never);
                }, theme);
                const dir = process.env.HANDOVER_SNAPS;
                const fits = async (sel: string, name: string): Promise<void> => {
                    await expect(page.locator(sel).first()).toBeVisible();
                    expect(await page.evaluate(q => {
                        const root = document.querySelector(q)!;
                        return [root, ...root.querySelectorAll('.handover-detail, .handover-list, .handover-body, .research-overview__waiting-item, .live-queue-row, .modal, .queue-pick-bar')]
                            .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map(e => e.className);
                    }, sel), name).toEqual([]);
                    // Nothing lies over it: the overview fills a phone.
                    expect(await page.evaluate(q => {
                        const r = document.querySelector(q)!.getBoundingClientRect();
                        return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(q);
                    }, sel), `${name} on top`).toBe(true);
                    if (dir) await page.screenshot({ path: `${dir}/${name}-de-${width}-${theme}.png` });
                };
                const file = page.locator('#research-overview .research-overview__waiting-item').filter({ hasText: TO });
                await expect(file).toHaveCount(1);
                await file.locator('.research-overview__waiting-row').click();
                // The overview may be redrawn meanwhile.
                await expect(() => file.locator('.handover-detail').scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass({ timeout: 10_000 });
                await fits('#research-overview', 'soubor');
                await file.locator('[data-handover="take-back"]').click();
                await fits('#handover-back-modal', 'vzit-zpet');
                await page.keyboard.press('Escape');
                await expect(page.locator('#handover-back-modal')).toHaveCount(0);
                if (width < 641) return; // A phone does not make a file.
                await pick(page, ['T0045', 'T0046', 'T0047']);
                // The overview may be redrawn meanwhile.
                await expect(() => give(page).scrollIntoViewIfNeeded({ timeout: 1_000 })).toPass({ timeout: 10_000 });
                await fits('#research-overview', 'fronta');
                await give(page).click();
                await page.locator('#handover-name').fill(TO);
                await page.locator('#handover-next').click();
                await expect(page.locator('#handover-tasks')).toBeVisible();
                await ready(page);
                await fits('#handover-modal', 'dialog');
            });
        }
    }
});
