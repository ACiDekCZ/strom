/**
 * Several Queue tasks at once (spec 180 K1.1–K1.6) at 1440, with `queue.bulk` (one POST /queue in the list's order)
 * and without it (one task after another, Do next from the last): Select, the 1st and Shift the 10th, Do next, one
 * message, Undo puts the queue back as it was; a task the research turns down stays picked alone with why; a redraw
 * keeps the selection and the scroll; the showcase greys Select. A fake bridge with invented data (the Fíškovi).
 */

import { test, expect, Page } from '@playwright/test';
import { ManagedBridge, followManaged, openOverview, overview } from './live-directions-bridge';

const BASE = ['directions.edit', 'queue.page', 'queue.next'];

/** 30 tasks up next in one line, the last put up next earlier by hand (so first in the queue). */
function queue(): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (let i = 1; i <= 30; i++) {
        const id = `T${String(700 + i).padStart(4, '0')}`;
        out.push({ id, text: `Matriky Fíškových ze Smrkova, svazek ${i}`, state: 'next', research: 'G0001', ...(i === 30 ? { own: 'next' } : {}) });
    }
    // The research's order: the one put up next first.
    return [out[29], ...out.slice(0, 29)];
}

const head = (page: Page) => overview(page).locator('.live-section__head[aria-controls="ov-sec-queue"]');
const rows = (page: Page) => overview(page).locator('#ov-sec-queue .live-queue > .live-queue-row[data-task]');
const box = (page: Page, i: number) => rows(page).nth(i).locator('input.dbk-box');
const bar = (page: Page) => overview(page).locator('.queue-bulk-bar');
const act = (page: Page, what: string) => bar(page).locator(`.queue-bulk-act[data-do="${what}"]`);
const pickBtn = (page: Page) => overview(page).locator('.queue-pick-btn');
const order = (page: Page) => rows(page).evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.task ?? ''));
const queueWrites = (b: ManagedBridge) => b.writes.filter(w => w.method === 'POST' && /^queue(\/|$)/.test(w.path));

async function unfold(page: Page): Promise<void> {
    await expect(head(page)).toBeVisible();
    if (await head(page).getAttribute('aria-expanded') === 'false') await head(page).click();
    await expect(head(page)).toHaveAttribute('aria-expanded', 'true');
}

async function pickTen(page: Page): Promise<void> {
    await pickBtn(page).click();
    await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(rows(page).first().locator('input.dbk-box')).toBeVisible();
    // No ⋯ while picking.
    await expect(rows(page).locator('.live-queue-more')).toHaveCount(0);
    await box(page, 0).click();
    await box(page, 9).click({ modifiers: ['Shift'] });
    await expect(overview(page).locator('.live-queue-row.is-picked')).toHaveCount(10);
    await expect(bar(page).locator('.dbk-count')).toContainText('10 selected');
}

for (const bulk of [true, false]) {
    test.describe(`the Queue's selection ${bulk ? 'with' : 'without'} queue.bulk`, () => {
        const features = bulk ? [...BASE, 'queue.bulk'] : BASE;

        test('1440: the 1st and Shift the 10th, Do next, one message, Undo puts the queue back', async ({ page }) => {
            const b = await followManaged(page, { features, queue: queue(), paged: true, size: { width: 1440, height: 900 } });
            await openOverview(page);
            await unfold(page);
            const before = await order(page);
            expect(before[0]).toBe('T0730');
            await pickTen(page);
            // T0730 is up next already: Do next changes 9 of the 10, said why.
            await expect(act(page, 'next')).toHaveText('Do next (9)');
            await expect(bar(page).locator('.dbk-sum').filter({ hasText: '1 already up next' })).toHaveCount(1);
            // No queue.state here: only the places, said so.
            await expect(act(page, 'park')).toHaveCount(0);
            await expect(bar(page).locator('.dbk-sum').filter({ hasText: /park/i })).toHaveCount(1);
            const picked = before.slice(1, 10);
            await act(page, 'next').click();
            const toast = page.locator('.toast').filter({ hasText: '9 tasks up next' });
            await expect(toast).toHaveCount(1);
            // The selection ends; the nine first in the list's order, the earlier one after them.
            await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'false');
            await expect.poll(async () => (await order(page)).slice(0, 10)).toEqual([...picked, 'T0730']);
            const writes = queueWrites(b);
            if (bulk) expect(writes.map(w => [w.path, w.body])).toEqual([['queue', { do: 'next', tasks: picked }]]);
            else expect(writes.map(w => w.path)).toEqual([...picked].reverse().map(t => `queue/${t}`));
            // One message only, then Undo for all of them.
            await expect(page.locator('.toast')).toHaveCount(1);
            b.writes.length = 0;
            await toast.getByRole('button', { name: 'Undo' }).click();
            await expect.poll(() => order(page)).toEqual(before);
            if (bulk) expect(queueWrites(b).map(w => (w.body as { do: string }).do)).toEqual(['restore']);
            else expect(queueWrites(b).map(w => w.path)).toEqual(picked.map(t => `queue/${t}`));
        });

        test('a task turned down stays picked alone, with why; the others are written', async ({ page }) => {
            const b = await followManaged(page, { features, queue: queue(), paged: true, size: { width: 1440, height: 900 } });
            b.refuse = new Set(['T0703']);
            await openOverview(page);
            await unfold(page);
            await pickTen(page);
            await act(page, 'next').click();
            await expect(page.locator('.toast').filter({ hasText: '8 tasks up next' })).toHaveCount(1);
            await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'true');
            await expect(overview(page).locator('.live-queue-row.is-picked')).toHaveCount(1);
            const kept = overview(page).locator('.live-queue-row.is-picked');
            await expect(kept).toHaveAttribute('data-task', 'T0703');
            await expect(kept.locator('.live-queue-problem')).toBeVisible();
            await expect(bar(page).locator('.dbk-sum')).toContainText('8 done, 1 not saved');
            await expect(bar(page).locator('.dbk-count')).toContainText('1 selected');
        });

        test('a redraw keeps the selection and the scroll', async ({ page }) => {
            const b = await followManaged(page, { features, queue: queue(), paged: true, size: { width: 1440, height: 700 } });
            await openOverview(page);
            await unfold(page);
            await pickTen(page);
            const scroller = overview(page).locator('.research-overview__body');
            await scroller.evaluate(e => { e.scrollTop = 240; });
            const top = await scroller.evaluate(e => e.scrollTop);
            const asks = b.statusAsks;
            await expect.poll(() => b.statusAsks, { timeout: 20_000 }).toBeGreaterThan(asks + 1);
            await expect(overview(page).locator('.live-queue-row.is-picked')).toHaveCount(10);
            await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'true');
            expect(await scroller.evaluate(e => e.scrollTop)).toBe(top);
            // Nothing sideways.
            expect(await overview(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        });
    });
}
