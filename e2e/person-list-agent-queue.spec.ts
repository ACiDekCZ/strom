/**
 * A list's task in the research's queue (spec 190 U4 §9): a task of the kind `list` says the list's name and its
 * brief cut to 80 characters instead of the research's own words, with "Open the list ›" after its kind (no mark),
 * which opens Lists of people on the list's waiting row; dropped through the ⋯ menu (`queue.state`), the toast says
 * the list will not be made and its waiting row goes, Undo wakes the task and brings the row back. Other tasks keep
 * the research's words. A fake bridge with invented data.
 */

import { test, expect, Page } from '@playwright/test';
import { followManaged, openOverview, overview } from './live-directions-bridge';

const FEATURES = ['directions.edit', 'queue.next', 'queue.state'];
/** The page's clock starts here (away from midnight UTC) and runs on; the list was asked for a minute before. */
const START = new Date('2026-12-17T14:01:00Z');
const GIVEN = '2026-12-17T14:00:00.000Z';

const BRIEF = 'Vystěhovalci z Vlčkovic do Ameriky po roce 1880, podle pasů a lodních seznamů, s rokem odjezdu a přístavem.';

const QUEUE = [
    { id: 'T0801', text: 'Seznam podle zadání', state: 'next', research: 'G0001', taskKind: 'list' },
    { id: 'T0802', text: 'Matriky Smrkov', state: 'next', research: 'G0001', taskKind: 'records' },
];

const head = (page: Page) => overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]');
const row = (page: Page, id: string) => overview(page).locator(`#ov-sec-queue .live-queue > .live-queue-row[data-task="${id}"]`);
const toast = (page: Page) => page.locator('.toast.show').last();
const lists = (page: Page) => page.locator('#person-lists-modal');

/** The list asked for and still on its way (as the dialog's send remembers it). */
async function rememberWaitingList(page: Page): Promise<void> {
    await page.evaluate(({ brief, at }) => {
        const id = window.Strom.DataManager.getCurrentTreeId();
        localStorage.setItem(`strom.listTasks.${id}`, JSON.stringify([
            { list: 'pl-vlck', name: 'Vystěhovalci', request: brief, task: 'T0801', state: 'queued', at },
        ]));
    }, { brief: BRIEF, at: GIVEN });
}

const waiting = (page: Page) => page.evaluate(() => {
    const id = window.Strom.DataManager.getCurrentTreeId();
    return (JSON.parse(localStorage.getItem(`strom.listTasks.${id}`) ?? '[]') as { list: string }[]).map(e => e.list);
});

async function openQueue(page: Page): Promise<void> {
    await openOverview(page);
    await expect(head(page)).toBeVisible();
    if (await head(page).getAttribute('aria-expanded') === 'false') await head(page).click();
    await expect(row(page, 'T0801')).toBeVisible();
}

test.describe('a list\'s task in the queue (spec 190 §9)', () => {
    test('says the list and its brief, "Open the list ›" opens its waiting row; other tasks keep their words', async ({ page }) => {
        await page.clock.install({ time: START });
        await followManaged(page, { features: FEATURES, queue: QUEUE, size: { width: 1440, height: 900 } });
        await rememberWaitingList(page);
        await openQueue(page);
        const text = row(page, 'T0801').locator('.live-queue-text');
        const cut = `${[...BRIEF].slice(0, 79).join('').trimEnd()}…`;
        await expect(text).toContainText(`List “Vystěhovalci”: ${cut}`);
        await expect(text).not.toContainText('Seznam podle zadání');
        const link = text.locator('.live-queue-list');
        await expect(link).toHaveText('Open the list ›');
        // After the kind's tag, a link without a mark.
        expect(await text.evaluate(t => {
            const kids = [...t.children];
            return kids.findIndex(k => k.classList.contains('live-queue-list')) > kids.findIndex(k => k.classList.contains('live-queue-kind'));
        })).toBe(true);
        await expect(link.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await expect(row(page, 'T0802').locator('.live-queue-text')).toContainText('Matriky Smrkov');
        await expect(row(page, 'T0802').locator('.live-queue-list')).toHaveCount(0);
        await link.click();
        await expect(lists(page)).toBeVisible();
        await expect(lists(page).locator('.pl-row.is-pending[aria-selected="true"] .pl-row-name')).toHaveText('Vystěhovalci');
    });

    test('dropped: the list will not be made, its waiting row goes; Undo brings both back', async ({ page }) => {
        await page.clock.install({ time: START });
        const b = await followManaged(page, { features: FEATURES, queue: QUEUE, size: { width: 1440, height: 900 } });
        await rememberWaitingList(page);
        await openQueue(page);
        await row(page, 'T0801').locator('.live-queue-more').click();
        await page.locator('#live-task-menu [data-action="drop"]').click();
        await expect(toast(page)).toContainText('Task dropped – the list “Vystěhovalci” will not be made.');
        await expect(row(page, 'T0801')).toHaveCount(0);
        expect(await waiting(page)).toEqual([]);
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await expect(row(page, 'T0801')).toBeVisible();
        await expect.poll(() => waiting(page)).toEqual(['pl-vlck']);
        expect(b.queue.some(q => q.id === 'T0801')).toBe(true);
    });
});
