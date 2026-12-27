import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, openResearch, pairHere, poll, HERE_CODE, type FakeBridge } from './research-bridge.js';
import { handoverFake } from '../src/__tests__/helpers/handover-fake';

/**
 * Handing one task over (spec 201 A1): from the task's ⋯ to the file and the text for its recipient, what stops it, and
 * what a task handed over offers. Against the fake bridge of spec 201 A0; every write goes sealed through the pairing.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec & { features: string[] } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const QUEUE = [
    { id: 'T0045', text: 'Find the marriage of Josef Vzorný and Marie Ukázková', state: 'next', pos: 1 },
    { id: 'T0046', text: 'Read the census of Lhotka 1880', state: 'next', pos: 2 },
];
const ONE = ['task.handover', 'task.handover.device'];

interface Setup { can?: boolean; handed?: boolean; paired?: boolean; preview?: (p: Rec) => void; remind?: boolean; what?: string; whatOut?: string }

async function setup(page: Page, o: Setup = {}): Promise<FakeBridge> {
    await page.clock.install({ time: new Date('2026-12-27T10:00:00') });
    const s = samples();
    const preview = s.preview as Rec;
    preview.task = { id: 'T0045', what: QUEUE[0].text };
    preview.about = [];
    o.preview?.(preview);
    const h = handoverFake(s);
    h.status = { ...h.status, jobs: [] };
    const waiting = structuredClone((s.status as Rec).waiting) as Rec[];
    if (o.handed) h.handed = { T0042: (waiting[0].handed as Rec).handover as string };
    if (o.remind === false) Object.assign(waiting[0].handed as Rec, { since: '2026-12-24', remind: false });
    if (o.what) {
        waiting[0].what = o.what;
        for (const at of [waiting[0].handed as Rec, h.samples.job as Rec]) {
            if (o.whatOut) at.whatOut = o.whatOut; else delete at.whatOut;
        }
    }
    const b = await fakeBridge(page, {
        features: ['status.parts', 'decide.here', 'queue.state', 'waiting.groups', 'waiting.kind', ...(o.can === false ? [] : ONE)],
        links: ['send', 'open', 'live', 'app', 'setup', 'book', 'task'],
        statusExtra: { queue: QUEUE.map((q, i) => (i === 0 && o.what ? { ...q, text: o.what } : q)), queueMore: 0 }, waiting: (o.handed ? waiting : []) as never, handover: h,
    });
    await page.addInitScript(() => localStorage.setItem('strom-live-section-prefs', JSON.stringify({ v: 2, s: { waiting: 'expanded', queue: 'expanded' } })));
    await openResearch(page);
    await page.clock.resume();
    await poll(page);
    if (o.paired !== false) await pairHere(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(page.locator('#research-overview .live-queue-row').first()).toBeVisible();
    return b;
}

const dialog = (page: Page): Locator => page.locator('#handover-modal');
const note = (page: Page): Locator => page.locator('#handover-note');
const menuOf = async (page: Page, task: string): Promise<Locator> => {
    await page.locator(`#research-overview .live-queue-more[data-task="${task}"], #research-overview .live-queue-row[data-task="${task}"] .live-queue-more`).first().click();
    return page.locator('#live-task-menu');
};
const start = async (page: Page, task = 'T0045'): Promise<void> => {
    await (await menuOf(page, task)).locator('[data-action="handover"]').click();
    await expect(dialog(page)).toBeVisible();
};
const toStep2 = async (page: Page, name = 'Karel Ukázkový'): Promise<void> => {
    await page.locator('#handover-name').fill(name);
    await page.locator('#handover-next').click();
    await expect(page.locator('#handover-create')).toBeEnabled();
    await expect(page.locator('#handover-create')).not.toHaveAttribute('aria-disabled', 'true');
};
/** The page loaded anew, with the research's Waiting drawn. */
const reopen = async (page: Page): Promise<void> => {
    await page.reload();
    await expect(page.locator('.person-card').first()).toBeVisible();
    await expect.poll(async () => {
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        return page.locator('#research-overview .research-overview__waiting-item').count();
    }, { timeout: 15_000 }).toBeGreaterThan(0);
};
const asked = (b: FakeBridge, route: string): Rec[] => b.handover!.asked.filter(a => a.route === route).map(a => a.body as Rec);

test.describe('Handing a task over', () => {
    test.use({ locale: 'en-US', viewport: { width: 1280, height: 900 } });

    test('to another person: two steps, the file, the text for the recipient', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const b = await setup(page);
        await start(page);
        await expect(page.locator('#handover-to-person')).toHaveAttribute('aria-checked', 'true');
        await expect(page.locator('#handover-to-person')).toBeFocused();
        await expect(note(page)).toHaveText('The recipient’s name is missing.');
        await expect(page.locator('#handover-next')).toHaveAttribute('aria-disabled', 'true');
        await toStep2(page);
        await expect(dialog(page).locator('.handover-stats')).toContainText('6');
        await expect(dialog(page)).toContainText('1 family photo');
        await expect(note(page)).toContainText('11');
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        const hand = asked(b, 'POST device/handover/hand');
        expect(hand).toHaveLength(1);
        expect(hand[0]).toMatchObject({ tasks: ['T0045'], to: { kind: 'person', name: 'Karel Ukázkový' }, expect: { bytes: 11534336, texts: 14 } });
        expect(hand[0]).not.toHaveProperty('aboutLiving');
        await expect(dialog(page)).toContainText('T0042 Josef Vzorný 2026-12-27.zip');
        await page.locator('#handover-copy').click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('#handover-letter').inputValue());
        await page.locator('#handover-reveal').click();
        await expect.poll(() => asked(b, 'POST device/handover/reveal')).toMatchObject([{ handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }]);
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        // The name is offered the next time.
        await start(page, 'T0046');
        await expect(page.locator('#handover-names option')).toHaveAttribute('value', 'Karel Ukázkový');
    });

    test('the research\'s name in the file: seen and changed, never empty; the name of today is in nothing that leaves, also after a reload', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const b = await setup(page, { handed: true });
        await start(page);
        const name = page.locator('#handover-from-name');
        const own = await name.inputValue();
        expect(own).not.toBe('');
        await page.locator('#handover-name').fill('Karel Ukázkový');
        await name.fill('  ');
        await expect(note(page)).toHaveText('The research name is missing.');
        await expect(page.locator('#handover-next')).toHaveAttribute('aria-disabled', 'true');
        await name.fill('Lhotka  families');
        await page.locator('#handover-next').click();
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toHaveValue(/Lhotka families: /, { timeout: 15_000 });
        expect(await page.locator('#handover-letter').inputValue()).not.toContain(own);
        const hand = asked(b, 'POST device/handover/hand')[0];
        expect(hand.fromName).toBe('Lhotka families');
        expect(JSON.stringify(hand)).not.toContain(own);
        await page.keyboard.press('Escape');

        // What was handed over: the name the research says left, else none; never today's.
        const waiting = b.waiting as unknown as { handed: Rec }[];
        for (const left of ['Lhotka families', undefined]) {
            if (left) waiting[0].handed.fromName = left; else delete waiting[0].handed.fromName;
            await page.evaluate(() => navigator.clipboard.writeText(''));
            await reopen(page);
            await page.locator('#research-overview .research-overview__waiting-item').first().locator('button').first().click();
            await page.locator('[data-handover="letter"]').click();
            await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe('');
            const text = await page.evaluate(() => navigator.clipboard.readText());
            expect(text).toContain(left ?? 'a family research: ');
            expect(text).not.toContain(own);
        }
        // Made once more: there is no step 1, the name stands with what leaves.
        await (await menuOf(page, 'T0042')).locator('[data-action="handover-again"]').click();
        await name.fill('Lhotka again');
        await expect(page.locator('#handover-create')).not.toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toHaveValue(/Lhotka again/, { timeout: 15_000 });
        expect(asked(b, 'POST device/handover/again')[0]).toMatchObject({ fromName: 'Lhotka again' });
        // What goes was asked for as the file of that handover made once more; without it the research refuses.
        const previews = b.handover!.asked.filter(a => a.route === 'GET handover/preview' && a.query.includes('T0042'));
        expect(previews.length).toBeGreaterThan(0);
        for (const p of previews) expect(new URLSearchParams(p.query).get('again')).toBe(b.handover!.handed.T0042);
    });

    test('to an own computer: everything goes, no reading of texts', async ({ page }) => {
        const b = await setup(page);
        await start(page);
        await page.keyboard.press('ArrowDown');
        await expect(page.locator('#handover-to-computer')).toBeFocused();
        await toStep2(page, 'Laptop');
        await expect(page.locator('#handover-texts')).toHaveCount(0);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        expect(asked(b, 'POST device/handover/hand')[0]).toMatchObject({ to: { kind: 'computer', name: 'Laptop' } });
        expect(asked(b, 'POST device/handover/hand')[0]).not.toHaveProperty('fromName');
        expect(b.handover!.asked.filter(a => a.route === 'GET handover/preview').at(-1)!.query).toContain('to=computer');
    });

    test('scans and texts: added by hand it says so, a text shown whole counts as read', async ({ page }) => {
        const b = await setup(page);
        await start(page);
        await toStep2(page);
        await page.locator('#handover-scans').click();
        await expect(page.locator('#handover-scan-M0012')).toBeChecked();
        await expect(page.locator('#handover-scan-M0040')).toBeDisabled();
        await page.locator('#handover-scan-M0033').check();
        await expect(page.locator('#handover-scan-M0033')).toBeFocused();
        await expect.poll(() => b.handover!.asked.filter(a => a.route === 'GET handover/preview').at(-1)!.query).toContain('with=M0033');
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-scans')).toBeFocused();
        await page.locator('#handover-texts').click();
        await expect(page.locator('#handover-texts-list li').first()).toBeVisible();
        await page.locator('#handover-texts-list').evaluate(l => { l.scrollTop = l.scrollHeight; });
        await page.waitForTimeout(200);
        await page.locator('#handover-finish').click();
        await expect.poll(() => asked(b, 'POST handover/texts-read').length).toBe(1);
    });

    test('about somebody who may be living: said first, made only after the confirmation', async ({ page }) => {
        const b = await setup(page, {
            preview: p => { p.about = [{ id: 'P0021', name: 'Alena Vzorná', born: '1938' }]; p.can = false; p.code = 'task.hand-living'; },
        });
        await start(page);
        await expect(page.locator('#handover-to-person')).toContainText('Alena Vzorná');
        await page.locator('#handover-name').fill('Karel Ukázkový');
        await page.locator('#handover-next').click();
        await expect(page.locator('#handover-create')).toHaveAttribute('aria-disabled', 'true');
        await page.locator('#handover-create').click({ force: true });
        expect(asked(b, 'POST device/handover/hand')).toHaveLength(0);
        await page.locator('#handover-living').check();
        await expect(page.locator('#handover-living')).toBeFocused();
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        expect(asked(b, 'POST device/handover/hand')[0]).toMatchObject({ aboutLiving: ['T0045'] });
    });

    for (const whatOut of ['Find the baptism of a living person', undefined]) {
        test(`about somebody who may be living: their name is in no text that leaves, also after a reload (${whatOut ? 'the name as it left' : 'only the number'})`, async ({ page, context }) => {
            await context.grantPermissions(['clipboard-read', 'clipboard-write']);
            const own = 'Find the baptism of Alena Vzorná, 1938';
            const b = await setup(page, { handed: true, what: own, whatOut, preview: p => { p.about = [{ id: 'P0021', name: 'Alena Vzorná', born: '1938' }]; } });
            const clean = async (): Promise<void> => {
                const text = await page.evaluate(() => navigator.clipboard.readText());
                expect(text).toContain(whatOut ?? 'T004');
                expect(text).not.toMatch(/Alena|Vzorná|1938/);
                await page.evaluate(() => navigator.clipboard.writeText(''));
            };
            await start(page);
            await page.locator('#handover-name').fill('Karel Ukázkový');
            await page.locator('#handover-next').click();
            await page.locator('#handover-living').check();
            await page.locator('#handover-create').click();
            await page.locator('#handover-copy').click({ timeout: 15_000 });
            expect(await page.locator('#handover-letter').inputValue()).not.toMatch(/Alena|Vzorná|1938/);
            await clean();
            expect(b.handover!.asked.filter(a => a.route === 'POST device/handover/hand')).toHaveLength(1);
            await page.keyboard.press('Escape');
            for (const again of [false, true]) {
                if (again) await reopen(page);
                await page.locator('#research-overview .research-overview__waiting-item', { hasText: 'Alena Vzorná' }).first().locator('button').first().click();
                for (const what of ['remind', 'letter']) {
                    await page.locator(`[data-handover="${what}"]`).click();
                    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe('');
                    await clean();
                }
            }
        });
    }

    test('cancelled while the file is made: nothing made; closed instead: the end is said below', async ({ page }) => {
        const b = await setup(page);
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await page.locator('#handover-stop').click();
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('.toast', { hasText: 'nothing was made' }).or(page.getByText(/nothing was made/i)).first()).toBeVisible();
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await page.locator('#handover-close').click();
        await expect(page.getByText('Show in folder').first()).toBeVisible({ timeout: 15_000 });
        await page.getByText('Show in folder').first().click();
        await expect.poll(() => asked(b, 'POST device/handover/reveal').length).toBe(1);
    });

    test('not enough room: why, without scans, or the same again with the choices kept', async ({ page }) => {
        const b = await setup(page);
        b.handover!.replies['POST device/handover/hand'] = { status: 507, body: { error: 'disk.full', code: 'disk.full', params: { free: 1_048_576, need: 13_631_488 } } };
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        const box = dialog(page).locator('[role="alertdialog"]');
        await expect(box).toBeVisible();
        await expect(box).toContainText('The disk has 1 MB free, the file needs 13 MB.');
        await expect(page.locator('#handover-no-scans')).toBeVisible();
        delete b.handover!.replies['POST device/handover/hand'];
        await page.locator('#handover-retry').click();
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
        const hands = asked(b, 'POST device/handover/hand');
        expect(hands).toHaveLength(2);
        expect((hands[1].to as Rec).name).toBe('Karel Ukázkový');
    });

    test('the connection lost while it is made: nobody says it failed, the same work is asked again', async ({ page }) => {
        const b = await setup(page);
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#handover-stop')).toBeVisible();
        b.down = true;
        await expect(page.locator('#handover-retry')).toBeVisible({ timeout: 25_000 });
        await expect(dialog(page)).not.toContainText('Nothing was made');
        await expect(dialog(page)).not.toContainText('The file was not made');
        b.down = false;
        // Found by itself once the research answers: nothing pressed, nothing made twice.
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 20_000 });
        expect(asked(b, 'POST device/handover/hand')).toHaveLength(1);
    });

    for (const done of [true, false]) {
        test(`no answer to Create: not known yet, then the research says it ${done ? 'is being made' : 'has no such file'}`, async ({ page }) => {
            const b = await setup(page);
            b.handover!.lost.push({ route: 'POST device/handover/hand', done });
            await start(page);
            await toStep2(page);
            await page.locator('#handover-create').click();
            await expect(page.locator('#handover-lead')).toContainText('stopped answering');
            await expect(dialog(page)).not.toContainText('Nothing was made');
            if (!done) {
                await expect(page.locator('#handover-lead')).toHaveText('The research is back. No file was made; it can be tried again.', { timeout: 20_000 });
                await page.locator('#handover-retry').click();
            }
            await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 25_000 });
            expect(b.handover!.done.filter(d => d.action === 'hand')).toHaveLength(1);
            expect(new Set(asked(b, 'POST device/handover/hand').map(x => x.ask)).size).toBe(1);
        });
    }

    for (const done of [true, false]) {
        test(`no answer to taking back: not known yet, then ${done ? 'it is back' : 'nothing was written'}`, async ({ page }) => {
            const b = await setup(page, { handed: true, remind: false });
            b.handover!.lost.push({ route: 'POST device/handover/take-back', done });
            await (await menuOf(page, 'T0042')).locator('[data-action="handover-take-back"]').click();
            await page.locator('#handover-take-back').click();
            await expect(page.locator('#handover-back-modal')).toContainText('is not known yet');
            if (done) {
                b.waiting = b.waiting!.filter(w => (w as unknown as Rec).kind !== 'handed');
                await expect(page.getByText('Task T0042 is back in the queue.')).toBeVisible({ timeout: 20_000 });
                await expect(page.locator('#handover-back-modal')).toHaveCount(0);
            } else await expect(page.locator('#handover-back-modal')).toContainText('Nothing was written', { timeout: 20_000 });
            expect(asked(b, 'POST device/handover/take-back')).toHaveLength(1);
        });
    }

    test('refused: the reason in words and nothing was made; changed meanwhile: what goes now', async ({ page }) => {
        const b = await setup(page);
        b.handover!.replies['POST device/handover/hand'] = { status: 409, body: { error: 'task.hand-state', code: 'task.hand-state' } };
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await expect(dialog(page).locator('[role="alertdialog"]')).toContainText(/nothing/i);
        await page.keyboard.press('Escape');
        const moved = { ...(b.handover!.samples.preview as Rec), bytes: 5_242_880 };
        b.handover!.replies['POST device/handover/hand'] = { status: 409, body: { error: 'handover.moved', code: 'handover.moved', params: { preview: moved } } };
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await expect(dialog(page)).toContainText('The research has changed meanwhile');
        await expect(note(page)).toContainText('5');
    });

    test('not paired: the pairing is offered first and the choices stay', async ({ page }) => {
        const b = await setup(page, { paired: false });
        await start(page);
        await toStep2(page);
        await page.locator('#handover-create').click();
        await expect(page.locator('#prompt-input')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toBeVisible();
        await expect(page.locator('#handover-create')).toContainText('Karel Ukázkový');
        expect(asked(b, 'POST device/handover/hand')).toHaveLength(0);
        await page.locator('#handover-create').click();
        await page.locator('#prompt-input').fill(HERE_CODE);
        await page.keyboard.press('Enter');
        await expect(page.locator('#handover-letter')).toBeVisible({ timeout: 15_000 });
    });

    test('handed over: in the queue without a place, taken back with undo', async ({ page }) => {
        const b = await setup(page, { handed: true, remind: false });
        const row = page.locator('#research-overview .live-queue-row--handed');
        await expect(row).toContainText('Karel Ukázkový');
        await expect(row.locator('.live-queue-num')).toHaveCount(0);
        const menu = await menuOf(page, 'T0042');
        await expect(menu.locator('[data-action="handover-again"]')).toBeVisible();
        await expect(menu.locator('[data-action="park"]')).toHaveCount(0);
        await menu.locator('[data-action="handover-take-back"]').click();
        await expect(page.locator('#handover-back-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#handover-back-modal')).toHaveCount(0);
        await (await menuOf(page, 'T0042')).locator('[data-action="handover-take-back"]').click();
        await page.locator('#handover-take-back').click();
        await expect(page.getByText('Task T0042 is back in the queue.')).toBeVisible();
        expect(asked(b, 'POST device/handover/take-back')).toMatchObject([{ handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }]);
        await page.getByRole('button', { name: 'Undo' }).last().click();
        await expect.poll(() => asked(b, 'POST device/handover/hand-again').length).toBe(1);
    });

    test('after 30 days: a reminder among what waits, copied, waited on', async ({ page, context }) => {
        await context.grantPermissions(['clipboard-read', 'clipboard-write']);
        const b = await setup(page, { handed: true });
        const item = page.locator('#research-overview .research-overview__waiting-item', { hasText: 'Najít křest' }).first();
        await expect(item).toContainText('37 days without a result');
        await item.locator('button').first().click();
        await page.locator('[data-handover="remind"]').click();
        expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Najít křest osoby Josef Vzorný');
        await page.locator('[data-handover="snooze"]').click();
        await expect.poll(() => asked(b, 'POST device/handover/snooze')).toMatchObject([{ handover: '9d1c02aa-5e47-4b1c-8f0a-2c6d7e913b54' }]);
    });

    test('a research that does not hand over: nothing of it is shown', async ({ page }) => {
        const b = await setup(page, { can: false, handed: true });
        await expect(page.locator('#research-overview .live-queue-row--handed')).toHaveCount(0);
        await expect((await menuOf(page, 'T0045')).locator('[data-action="handover"]')).toHaveCount(0);
        expect(b.handover!.asked).toEqual([]);
    });
});

test.describe('Handing a task over, a long name in German at 1024 px', () => {
    test.use({ locale: 'de-DE', viewport: { width: 1024, height: 768 } });
    test('the note keeps its width, the button takes its own row, nothing runs over', async ({ page }) => {
        await setup(page);
        await start(page);
        await toStep2(page, 'Hostivít Pivoňka-Ukázkový mladší z Dolního Pivoňkova');
        const n = (await note(page).boundingBox())!;
        expect(n.width).toBeGreaterThan(150);
        expect(n.height).toBeLessThan(80);
        expect(await dialog(page).locator('.handover-modal').evaluate(m => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1);
    });
});

test.describe('Handing a task over at 390 px', () => {
    test.use({ locale: 'en-US', viewport: { width: 390, height: 844 } });
    test('the item is greyed with its reason; back to the queue works', async ({ page }) => {
        await setup(page, { handed: true });
        const item = (await menuOf(page, 'T0045')).locator('[data-action="handover"]');
        await expect(item).toHaveAttribute('aria-disabled', 'true');
        await expect(item).toContainText('on the computer');
        await item.click({ force: true });
        await expect(dialog(page)).toHaveCount(0);
    });
});
