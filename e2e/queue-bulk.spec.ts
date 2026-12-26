/**
 * Several Queue tasks at once (spec 180 K1.1–K1.6) at 1440, with `queue.bulk` (one POST /queue in the list's order)
 * and without it (one task after another, Do next from the last): Select, the 1st and Shift the 10th, Do next, one
 * message, Undo puts the queue back as it was; a task the research turns down stays picked alone with why; a redraw
 * keeps the selection and the scroll; Drop… asks first with the count, Undo brings them back. A phone of 390 (spec
 * 180 §7): a long press starts the selection, the bar a sheet with the main action and More ▾ (the app's bottom sheet
 * with the rest, greyed with why); a phone sideways keeps the bar one row; 1024 dark nothing sideways; the overview's
 * own window picks and writes through the main window. A fake bridge with invented data (the Fíškovi).
 */

import { test, expect, Page } from '@playwright/test';
import { BRIDGE, ManagedBridge, followManaged, openOverview, overview } from './live-directions-bridge';

const BASE = ['directions.edit', 'queue.page', 'queue.next'];
const STATE = [...BASE, 'queue.state'];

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

/** A finger's long press on a row (a touch pointer held 650 ms, then lifted). */
async function longPress(page: Page, i: number): Promise<void> {
    const row = rows(page).nth(i).locator('.live-queue-text');
    const at = await row.boundingBox();
    if (!at) throw new Error('no row');
    const init = { pointerType: 'touch', isPrimary: true, button: 0, buttons: 1, pointerId: 7, clientX: at.x + 30, clientY: at.y + 8, bubbles: true };
    await row.dispatchEvent('pointerdown', init);
    await page.waitForTimeout(650);
    await page.evaluate((o) => document.body.dispatchEvent(new PointerEvent('pointerup', o)), { ...init, buttons: 0 });
    await page.waitForTimeout(450);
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

        test('Drop… asks first, its count in the title and the button; Undo brings the tasks back', async ({ page }) => {
            const b = await followManaged(page, { features: bulk ? [...STATE, 'queue.bulk'] : STATE, queue: queue(), paged: true, size: { width: 1440, height: 900 } });
            await openOverview(page);
            await unfold(page);
            const before = await order(page);
            await pickTen(page);
            await expect(act(page, 'drop')).toHaveText('Drop… (10)');
            await expect(act(page, 'drop')).toHaveClass(/queue-bulk-act--danger/);
            await act(page, 'drop').click();
            const confirm = page.locator('#confirmation-modal');
            await expect(confirm).toContainText('Drop 10 tasks?');
            await expect(confirm.locator('#confirm-ok-btn')).toHaveText('Drop 10 tasks');
            await confirm.locator('#confirm-ok-btn').click();
            const toast = page.locator('.toast').filter({ hasText: '10 tasks dropped' });
            await expect(toast).toHaveCount(1);
            await expect.poll(async () => (await order(page)).slice(0, 3)).toEqual(before.slice(10, 13));
            if (bulk) expect(queueWrites(b).map(w => [w.path, (w.body as { do: string }).do])).toEqual([['queue', 'drop']]);
            else expect(queueWrites(b)).toHaveLength(10);
            await toast.getByRole('button', { name: 'Undo' }).click();
            await expect.poll(async () => (await order(page)).slice(0, 12)).toEqual(before.slice(0, 12));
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

test.describe('the Queue\'s selection on a phone and a tablet (spec 180 §7)', () => {
    const features = [...STATE, 'queue.bulk', 'queue.own'];
    // A task's own place (To the end, Reset to default) where the research takes branches outside the lines.
    const caps = { directionsWrite: true, directionsOrder: true, orderMode: 'weight', directionKinds: ['ancestors', 'descendants', 'question'],
        duplicateDirections: false, offLineBranches: true };

    test('390: a long press starts it, a tap adds; the bar a sheet with Do next and More ▾; Park from the sheet', async ({ page }) => {
        const b = await followManaged(page, { features, caps, queue: queue(), paged: true, size: { width: 390, height: 844 } });
        await page.locator('#live-panel .live-panel-toggle').click();
        await expect(overview(page)).toHaveClass(/research-overview--sheet/);
        await unfold(page);
        // "Select" stays in the filter's row for those who do not know the long press.
        await expect(pickBtn(page)).toBeVisible();
        await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'false');
        await expect(rows(page).nth(1)).toHaveClass(/queue-press/);
        await longPress(page, 1);
        await expect(pickBtn(page)).toHaveAttribute('aria-pressed', 'true');
        await expect(overview(page).locator('.live-queue-row.is-picked')).toHaveCount(1);
        await expect(rows(page).nth(1)).toHaveClass(/is-picked/);
        await rows(page).nth(3).locator('.live-queue-text').click();
        await expect(overview(page).locator('.live-queue-row.is-picked')).toHaveCount(2);
        const picked = await overview(page).locator('.live-queue-row.is-picked').evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.task));
        await expect(bar(page)).toHaveClass(/dbk-bar--sheet/);
        await expect(bar(page).locator('.dbk-count')).toContainText('2 selected');
        await expect(bar(page).locator('.queue-bulk-act')).toHaveCount(2);
        await expect(act(page, 'next')).toHaveClass(/queue-bulk-act--primary/);
        await expect(act(page, 'next')).toHaveText('Do next (2)');
        const more = bar(page).locator('.queue-bulk-more');
        await expect(more).toHaveText('More ▾');
        // Both 44 px high, side by side across the bar.
        const [a, m] = [await act(page, 'next').boundingBox(), await more.boundingBox()];
        expect(a!.height).toBeGreaterThanOrEqual(43.5);
        expect(Math.abs(a!.y - m!.y)).toBeLessThan(1);
        await more.click();
        const sheet = page.locator('#queue-bulk-sheet');
        await expect(sheet).toBeVisible();
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        await expect(sheet.locator('.live-task-menu__title')).toHaveText('2 selected');
        expect(await sheet.locator('.context-menu-item, .context-menu-divider').evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.do ?? '—')))
            .toEqual(['last', 'default', '—', 'park', 'drop']);
        await expect(sheet.locator('[data-do="last"]')).toContainText('To the end (2)');
        await expect(sheet.locator('[data-do="last"] .research-direction-menu__hint')).toHaveText('After everything else in the queue');
        await expect(sheet.locator('[data-do="default"]')).toHaveAttribute('aria-disabled', 'true');
        await expect(sheet.locator('[data-do="default"] .research-direction-menu__hint')).toHaveText('No selected task has its own place.');
        await expect(sheet.locator('[data-do="drop"]')).toHaveClass(/queue-bulk-sheet__item--danger/);
        // A greyed one does nothing; Escape closes, the focus back on More ▾.
        await sheet.locator('[data-do="default"]').click({ force: true });
        await expect(sheet).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        await expect(more).toBeFocused();
        await more.click();
        await page.locator('#queue-bulk-sheet [data-do="park"]').click();
        await expect(page.locator('#queue-bulk-sheet')).toHaveCount(0);
        await expect(page.locator('.toast').filter({ hasText: '2 tasks parked' })).toHaveCount(1);
        expect(queueWrites(b).map(w => [w.path, w.body])).toEqual([['queue', { do: 'park', tasks: picked }]]);
        expect(await overview(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    });

    test('a phone sideways: the bar one row, at most 52 px', async ({ page }) => {
        await followManaged(page, { features, queue: queue(), paged: true, size: { width: 844, height: 390 } });
        await openOverview(page);
        await unfold(page);
        await pickBtn(page).click();
        await box(page, 1).click();
        await box(page, 2).click();
        await expect(bar(page)).toHaveClass(/dbk-bar--sheet/);
        const h = await bar(page).evaluate(e => e.getBoundingClientRect().height);
        expect(h).toBeLessThanOrEqual(52);
        const tops = await bar(page).locator('.dbk-count, .queue-bulk-act, .dbk-clear').evaluateAll(ls => ls.map(l => Math.round(l.getBoundingClientRect().top + l.getBoundingClientRect().height / 2)));
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(3);
    });

    test('1024 dark: the bar\'s actions wrap, nothing sideways', async ({ page }) => {
        await followManaged(page, { features, queue: queue(), paged: true, size: { width: 1024, height: 768 } });
        await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
        await openOverview(page);
        await unfold(page);
        await pickTen(page);
        await expect(act(page, 'drop')).toBeVisible();
        await expect(bar(page)).not.toHaveClass(/dbk-bar--sheet/);
        expect(await overview(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        expect(await bar(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    });
});

test.describe('the Queue\'s selection in the overview\'s own window', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('picked and Do next there, written by the main window (queue-bulk); the window never asks the bridge', async ({ page }) => {
        const b = await followManaged(page, { features: [...BASE, 'queue.bulk'], queue: queue(), paged: true });
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        const asked: string[] = [];
        popup.on('request', (req) => { if (req.url().startsWith(BRIDGE.slice(0, 22))) asked.push(req.url()); });
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const ov = popup.locator('#research-overview');
        const qHead = ov.locator('.live-section__head[aria-controls="ov-sec-queue"]');
        await expect(qHead).toBeVisible();
        if (await qHead.getAttribute('aria-expanded') === 'false') await qHead.click();
        const prow = ov.locator('#ov-sec-queue .live-queue > .live-queue-row[data-task]');
        const before = await prow.evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.task ?? ''));
        await ov.locator('.queue-pick-btn').click();
        await prow.nth(1).locator('input.dbk-box').click();
        await prow.nth(3).locator('input.dbk-box').click({ modifiers: ['Shift'] });
        await expect(ov.locator('.live-queue-row.is-picked')).toHaveCount(3);
        await ov.locator('.queue-bulk-bar .queue-bulk-act[data-do="next"]').click();
        const picked = before.slice(1, 4);
        await expect.poll(() => queueWrites(b).map(w => [w.path, w.body])).toEqual([['queue', { do: 'next', tasks: picked }]]);
        await expect.poll(async () => (await prow.evaluateAll(ls => ls.map(l => (l as HTMLElement).dataset.task ?? ''))).slice(0, 4))
            .toEqual([...picked, before[0]]);
        expect(asked.filter(u => /\/queue(\/T\d+)?$/.test(u))).toEqual([]);
    });
});

test.describe('tasks handed over (spec 201) among the picked', () => {
    const TO = 'Hostivít Pivoňka-Ukázkový z Dolního Pivoňkova';
    /** Nothing of the bar's words under the toast; the toast itself in the window. */
    const covered = (page: Page) => page.evaluate(() => {
        const t = document.querySelector('.toast.show[data-kind="queue-next"]:not(.toast-held)')?.getBoundingClientRect();
        const b = document.querySelector('.queue-bulk-bar')?.getBoundingClientRect();
        if (!t || !b) return 'not drawn';
        if (t.top < 0 || t.left < 0 || t.right > innerWidth || t.bottom > innerHeight) return 'out of the window';
        return t.left < b.right && b.left < t.right && t.top < b.bottom && b.top < t.bottom ? 'covered' : 'clear';
    });

    for (const [width, height, locale] of [[1440, 900, 'en-US'], [1024, 900, 'de-DE'], [390, 844, 'de-DE']] as const) {
        test.describe(`${width}`, () => {
            test.use({ locale });
            test(`${width}: gone from the queue, the bar still says which and why; the toast covers none of it`, async ({ page }) => {
                const b = await followManaged(page, { features: [...BASE, 'queue.bulk', 'waiting.groups'], queue: queue(), paged: true, size: { width, height }, fastReconnect: true });
                b.handOver = new Map([['T0702', { to: TO, since: '2026-12-24' }], ['T0703', { to: TO, since: '2026-12-24' }]]);
                if (width === 390) await page.locator('#live-panel .live-panel-toggle').click();
                else await openOverview(page);
                await unfold(page);
                await pickBtn(page).click();
                for (const i of [1, 2, 3, 4]) await box(page, i).click();
                await act(page, 'next').click();
                await expect(page.locator('.toast.show[data-kind="queue-next"]')).toHaveCount(1);
                // The research no longer has them in its queue: no row, the bar has them with whom they are.
                await expect(rows(page).and(page.locator('[data-task="T0703"]'))).toHaveCount(0);
                const missed = bar(page).locator('.queue-bulk-missed__task');
                await expect(missed).toHaveCount(2);
                for (const [i, n] of [[0, 2], [1, 3]]) {
                    await expect(missed.nth(i)).toContainText(`svazek ${n}`);
                    await expect(missed.nth(i)).toContainText(TO);
                }
                await expect(bar(page).locator('.dbk-sum')).toHaveText(width === 1440 ? '2 done, 2 not saved:' : '2 erledigt, 2 nicht gespeichert:');
                await expect.poll(() => covered(page)).toBe('clear');
                // The next status takes nothing of it.
                await page.waitForResponse(r => r.url().includes('/events'));
                await page.waitForResponse(r => r.url().includes('/events'));
                await expect(missed).toHaveCount(2);
                for (const theme of ['light', 'dark']) {
                    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                    expect(await overview(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                    expect(await bar(page).evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                    await expect.poll(() => covered(page)).toBe('clear');
                    if (process.env.HANDED_SNAPS) await page.screenshot({ path: `${process.env.HANDED_SNAPS}/fronta-${locale.slice(0, 2)}-${width}-${theme}.png` });
                }
                await bar(page).locator('.dbk-clear').click();
                await expect(bar(page)).toHaveCount(0);
            });
        });
    }
});
