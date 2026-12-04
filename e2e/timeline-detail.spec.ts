import { test, expect, type Page } from '@playwright/test';
import { openApp, card, importJsonAsNewTree } from './helpers.js';

/**
 * The person's detail on the Timeline (spec 128 §1–§3, §6): a click on a life
 * line, a name or a dot opens the detail (the row opens, the panel on the
 * right) and never changes the focus; another row switches it, ↑ / ↓ step,
 * Escape and × close it. The chip on the bar: "Focused: … ×" (the × hides it,
 * the focus stays); Family on the axis is the window's selection (spec 164 §3).
 */

async function openTimeline(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    // A phone has the view in the More sheet: switched directly.
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-container .timeline-bar').first()).toBeVisible();
}

const focusId = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
const detailId = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail()?.personId ?? null);
/** A row (not the pinned copy of the focused person) by a name it shows. */
const row = (page: Page, name: string) => page.locator('#timeline-container .timeline-bar:not(.is-pinned)', { hasText: name }).first();

test('a click on a line, a name or a dot opens the detail without a new focus; another row switches it, ↑ / ↓ step, Escape and × close it', async ({ page }) => {
    await openTimeline(page);
    const before = await focusId(page);
    const panel = page.locator('#tree-container > aside.tld');
    await expect(panel).toHaveCount(0);

    // The line.
    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    await expect(panel).toBeVisible();
    expect(await detailId(page)).toBe(hannaId);
    expect(await focusId(page)).toBe(before);
    await expect(panel.locator('.tld-name')).toContainText('Hanna');
    await expect(page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${hannaId}"]`)).toHaveCount(1);
    // The axis narrows by the panel; the panel stands right of it.
    const [box, side] = await Promise.all([
        page.locator('#timeline-container').boundingBox(), panel.boundingBox(),
    ]);
    expect(Math.round(box!.x + box!.width)).toBeLessThanOrEqual(Math.round(side!.x) + 1);

    // Another row's name switches the detail.
    const johan = row(page, 'Johan');
    const johanId = await johan.getAttribute('data-person-id');
    await johan.locator('.tl-name').click();
    await expect.poll(() => detailId(page)).toBe(johanId);
    await expect(panel.locator('.tld-name')).toContainText('Johan');
    expect(await focusId(page)).toBe(before);

    // ↑ / ↓: the previous / next row's detail.
    const order = await page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()!.rows.map(r => r.personId));
    const i = order.indexOf(johanId!);
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => detailId(page)).toBe(order[i + 1]);
    await page.keyboard.press('ArrowUp');
    await expect.poll(() => detailId(page)).toBe(johanId);

    // Escape closes it; the focus never moved.
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    expect(await detailId(page)).toBeNull();
    expect(await focusId(page)).toBe(before);

    // A dot opens the detail on its point in the chronology.
    const dot = row(page, 'Johan').locator('.tl-dot[data-ev]').first();
    await dot.click({ force: true });
    await expect(panel).toBeVisible();
    await expect(panel.locator('.tld-ev.is-on')).toHaveCount(1);
    // × closes it.
    await panel.locator('.tld-x').click();
    await expect(panel).toHaveCount(0);
    expect(await focusId(page)).toBe(before);
});

test('Focus from the actions shows the chip; its × hides the chip and the pinned row, the focus stays; Family on the axis and its ×', async ({ page }) => {
    await openTimeline(page);
    const chips = page.locator('#timeline-toolbar .tl-chips');
    const focusChip = chips.locator('.tl-chip[data-chip="focus"]');
    await expect(focusChip).toHaveCount(1);

    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    const panel = page.locator('#tree-container > aside.tld');
    await panel.locator('.tld-more').click();
    const menu = page.locator('.context-menu.tld-menu');
    await expect(menu).toBeVisible();
    await menu.locator('[data-action="focus"]').click();
    await expect.poll(() => focusId(page)).toBe(hannaId);
    await expect(focusChip.locator('.tl-chip-name')).toContainText('Hanna');
    // The detail stays open on the same person.
    expect(await detailId(page)).toBe(hannaId);

    // The chip's ×: the chip goes, the focus stays.
    await focusChip.locator('.tl-chip-x').click();
    await expect(focusChip).toHaveCount(0);
    expect(await focusId(page)).toBe(hannaId);
    await expect(page.locator('#timeline-container .timeline-bar.is-pinned')).toHaveCount(0);

    // Family on the axis (spec 164 §3): the window's selection "Family: Hanna" and the scope Selection; the bar's × goes back.
    const bars = () => page.locator('#timeline-container .timeline-bar:not(.is-pinned)').count();
    const all = await bars();
    await panel.locator('.tld-more').click();
    await menu.locator('[data-action="family"]').click();
    const ring = page.locator('#timeline-toolbar .tl-ring');
    await expect(ring).toBeVisible();
    await expect(page.locator('#timeline-scope-sel')).toHaveClass(/active/);
    await expect(page.locator('#timeline-scope-sel')).toContainText('Hanna');
    await expect.poll(bars).toBeLessThan(all);
    await ring.locator('.tl-chip-x').click();
    await expect(ring).toBeHidden();
    await expect.poll(bars).toBe(all);
    expect(await page.evaluate(() => window.Strom.UI.viewScope('timeline'))).not.toBe('sel');
});

test('the person page from the detail and back: the axis as it stood, the detail open again', async ({ page }) => {
    await openTimeline(page);
    const hanna = row(page, 'Hanna');
    const hannaId = await hanna.getAttribute('data-person-id');
    await hanna.locator('.tl-bar-rect').click();
    const panel = page.locator('#tree-container > aside.tld');
    await panel.locator('[data-tld-act="page"]').click();
    const pp = page.locator('.person-page');
    await expect(pp).toBeVisible();
    await page.locator('.pp-close').click();
    await expect(pp).toHaveCount(0);
    await expect(panel).toBeVisible();
    expect(await detailId(page)).toBe(hannaId);
    await expect(page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${hannaId}"]`)).toHaveCount(1);
});

test('a phone: the detail opens as a sheet and closes', async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await openTimeline(page);
    const hanna = row(page, 'Hanna');
    await hanna.locator('.tl-name').click();
    const sheet = page.locator('.bottom-sheet.tld-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.locator('.tld-name')).toContainText('Hanna');
    await expect(page.locator('#tree-container > aside.tld')).toHaveCount(0);
    await sheet.locator('.tld-x').click();
    await expect(sheet).toHaveCount(0);
    expect(await detailId(page)).toBeNull();
    await context.close();
});

// ── Spec 128 §4, §5, §10, §11 ──

const panelOf = (page: Page) => page.locator('#tree-container > aside.tld');
const bigOf = (page: Page) => page.locator('#tree-container > section.tld-big');
const viewOf = (page: Page) => page.evaluate(() => window.Strom.TreeRenderer.getTimelineView());
const scrollOf = (page: Page) => page.evaluate(() => document.getElementById('timeline-container')!.scrollTop);
const activeRowId = (page: Page) => page.evaluate(() => {
    const a = document.activeElement as Element | null;
    return a?.matches('.timeline-bar') ? a.getAttribute('data-person-id') : null;
});

test.describe('a desktop (1440)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the larger detail over the axis: two columns, the chart without its axis; Escape and ← back at the same years and scroll', async ({ page }) => {
        await openTimeline(page);
        await page.locator('#timeline-toolbar .tl-zoom-in').click();
        await page.locator('#timeline-toolbar .tl-zoom-in').click();
        await expect.poll(() => viewOf(page)).not.toBeNull();
        await page.evaluate(() => { document.getElementById('timeline-container')!.scrollTop = 40; });
        await row(page, 'Hanna').locator('.tl-bar-rect').click();
        await expect(panelOf(page)).toBeVisible();
        const view = await viewOf(page);
        const top = await scrollOf(page);

        await panelOf(page).locator('[data-tld-act="big"]').click();
        const big = bigOf(page);
        await expect(big).toBeVisible();
        expect((await page.evaluate(() => window.Strom.TreeRenderer.getTimelineDetail()))?.big).toBe(true);
        await expect(big.locator('.tld-name')).toContainText('Hanna');
        // Two columns at 1440; the life chart in the larger detail; the axis under it hidden, out of the keyboard's way.
        await expect(big.locator('.tld-big-body:not(.tld-big-body--one)')).toHaveCount(1);
        await expect(big.locator('.tld-big-chart .pp-chart')).toHaveCount(1);
        await expect(page.locator('#timeline-container > .tl-body')).toHaveAttribute('inert', '');
        // Over the whole width (the panel's place too).
        const [bb, tc] = await Promise.all([big.boundingBox(), page.locator('#tree-container').boundingBox()]);
        expect(Math.abs(bb!.width - tc!.width)).toBeLessThanOrEqual(1);
        expect(await big.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

        await page.keyboard.press('Escape');
        await expect(big).toHaveCount(0);
        await expect(panelOf(page)).toBeVisible();
        expect(await viewOf(page)).toEqual(view);
        expect(await scrollOf(page)).toBe(top);

        // ← in the head: the same.
        await panelOf(page).locator('[data-tld-act="big"]').click();
        await expect(big).toBeVisible();
        await big.locator('.tld-back').click();
        await expect(big).toHaveCount(0);
        await expect(panelOf(page)).toBeVisible();
        expect(await viewOf(page)).toEqual(view);
        expect(await scrollOf(page)).toBe(top);
    });

    test('a card on hover over a line after a pause: the name, the life and the age in the year under the pointer; Escape and a move away hide it', async ({ page }) => {
        await openTimeline(page);
        const bar = row(page, 'Johan').locator('.tl-bar-rect');
        const b = (await bar.boundingBox())!;
        const card = page.locator('.tl-hover');
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 2 });
        await expect(card).toBeVisible();
        await expect(card.locator('.tl-hover-t')).toContainText('Johan');
        await expect(card).toContainText(/in \d{4}: (about )?\d+ years?/);
        // Kept inside the window, beside the pointer.
        const c = (await card.boundingBox())!;
        expect(c.x + c.width).toBeLessThanOrEqual(1440);
        expect(c.x).toBeGreaterThan(b.x + b.width / 2);
        // No system tooltip on screen.
        expect(await page.locator('#timeline-container .timeline-bar title').count()).toBe(0);
        await page.keyboard.press('Escape');
        await expect(card).toHaveCount(0);
        // A dot: its event and its year.
        const dot = row(page, 'Johan').locator('.tl-dot[data-ev]').first();
        const year = await dot.getAttribute('data-ev');
        const d = (await dot.boundingBox())!;
        await page.mouse.move(d.x + d.width / 2, d.y + d.height / 2, { steps: 2 });
        await expect(card).toBeVisible();
        await expect(card).toContainText(year!);
        // Off the line: gone.
        await page.mouse.move(5, 5);
        await expect(card).toHaveCount(0);
    });

    test('the keyboard: one tab stop for the rows, ↑ / ↓ move it, Enter opens the detail on the name, Escape by layers back to the row', async ({ page }) => {
        await openTimeline(page);
        const rows = page.locator('#timeline-container .timeline-bar:not(.is-pinned)[role="button"]');
        await expect(page.locator('#timeline-container .timeline-bar[tabindex="0"]')).toHaveCount(1);
        const order = await page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()!.rows.map(r => r.personId));
        expect(await rows.count()).toBe(order.length);
        const label = await rows.first().getAttribute('aria-label');
        expect(label).toMatch(/\d{4}/);
        await page.locator('#timeline-container .timeline-bar[tabindex="0"]').focus();
        const first = await activeRowId(page);
        const i = order.indexOf(first!);
        await page.keyboard.press('ArrowDown');
        await expect.poll(() => activeRowId(page)).toBe(order[i + 1]);
        await expect(page.locator(`#timeline-container .timeline-bar[tabindex="0"][data-person-id="${order[i + 1]}"]`)).toHaveCount(1);
        // The focus ring shows on the row with the keyboard.
        const ring = page.locator(`#timeline-container .timeline-bar[data-person-id="${order[i + 1]}"] .tl-kbd-ring`);
        expect(await ring.evaluate(el => getComputedStyle(el).opacity !== '0' && getComputedStyle(el).display !== 'none')).toBe(true);
        await page.keyboard.press('ArrowUp');
        await expect.poll(() => activeRowId(page)).toBe(first);
        expect(await detailId(page)).toBeNull();

        // Enter: the detail, the keyboard on its name.
        await page.keyboard.press('Enter');
        await expect(panelOf(page)).toBeVisible();
        expect(await detailId(page)).toBe(first);
        await expect.poll(() => page.evaluate(() => document.activeElement?.matches('h2.tld-name') ?? false)).toBe(true);
        // The larger detail, then Escape by layers: the larger detail, the detail, the row.
        await panelOf(page).locator('[data-tld-act="big"]').click();
        await expect(bigOf(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(bigOf(page)).toHaveCount(0);
        await expect(panelOf(page)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(panelOf(page)).toHaveCount(0);
        await expect.poll(() => activeRowId(page)).toBe(first);
        // Space opens it too.
        await page.keyboard.press(' ');
        await expect(panelOf(page)).toBeVisible();
        expect(await detailId(page)).toBe(first);
    });

    test('↓ beyond the drawn window of a long axis: the next row drawn, scrolled to and focused', async ({ page }, testInfo) => {
        const persons: Record<string, unknown> = {};
        for (let i = 0; i < 170; i++) {
            const id = `p_${String(i).padStart(3, '0')}`;
            persons[id] = {
                id, firstName: `Ansel${i}`, lastName: 'Quorrow', gender: i % 2 ? 'female' : 'male', birthDate: String(1800 + i),
                isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
            };
        }
        const file = testInfo.outputPath('long-axis.json');
        const { writeFileSync } = await import('node:fs');
        writeFileSync(file, JSON.stringify({ version: 11, persons, partnerships: {} }));
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();
        await importJsonAsNewTree(page, file, 'Long axis');
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await page.evaluate(() => window.Strom.UI.applyTimelineScope('tree', {}));
        await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()?.rows.length ?? 0)).toBe(170);
        const order = await page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()!.rows.map(r => r.personId));
        const drawn = await page.locator('#timeline-container .timeline-bar:not(.is-pinned)').count();
        expect(drawn).toBeLessThan(170);
        await page.locator('#timeline-container .timeline-bar[tabindex="0"]').focus();
        const start = order.indexOf((await activeRowId(page))!);
        for (let k = 0; k < drawn + 5; k++) await page.keyboard.press('ArrowDown');
        await expect.poll(() => activeRowId(page)).toBe(order[start + drawn + 5]);
        const r = (await page.locator(`#timeline-container .timeline-bar[data-person-id="${order[start + drawn + 5]}"]`).boundingBox())!;
        expect(r.y).toBeGreaterThan(0);
        expect(r.y + r.height).toBeLessThanOrEqual(900);
    });

    test('the focused person\'s pinned row sticks under the ruler while the rows scroll; none when that row is the first', async ({ page }) => {
        // Low enough for the sample's rows to scroll.
        await page.setViewportSize({ width: 1440, height: 420 });
        await openTimeline(page);
        const order = await page.evaluate(() => window.Strom.TreeRenderer.getTimelineModel()!.rows.map(r => r.personId));
        const fid = await focusId(page);
        // The pinned copy on top of the rows (the sticky layer has one more, hidden until a scroll).
        const pinned = page.locator('#timeline-container svg.timeline-svg > g.timeline-bar.is-pinned');
        if (order[0] === fid) await expect(pinned).toHaveCount(0);
        else await expect(pinned).toHaveCount(1);
        // The first row's person focused: no pinned copy.
        await page.evaluate((id) => window.Strom.TreeRenderer.setFocus(id as never), order[0]);
        await expect.poll(() => focusId(page)).toBe(order[0]);
        await expect(pinned).toHaveCount(0);
        // Another focused: pinned on top; a scroll keeps the sticky layer under the bar.
        await page.evaluate((id) => window.Strom.TreeRenderer.setFocus(id as never), order[order.length - 1]);
        await expect(pinned).toHaveCount(1);
        const tc = page.locator('#timeline-container');
        const canScroll = await tc.evaluate(el => el.scrollHeight - el.clientHeight);
        test.skip(canScroll < 60, 'the sample does not scroll at this height');
        await tc.evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')); });
        const layer = page.locator('#timeline-container svg.timeline-svg > g.tl-sticky');
        await expect(layer).not.toHaveAttribute('visibility', 'hidden');
        const [lb, bar] = await Promise.all([layer.boundingBox(), page.locator('#timeline-toolbar').boundingBox()]);
        expect(Math.abs(lb!.y - (bar!.y + bar!.height))).toBeLessThanOrEqual(2);
        // A pinned year: the ages of the rows scrolled under the stuck layer are clipped at its edge, not drawn over it.
        await page.evaluate(() => window.Strom.TreeRenderer.pinTimelineYear(1880));
        const over = page.locator('#timeline-container .tl-body > .tl-overlay-box');
        await expect(over).toHaveCount(1);
        const clip = await over.evaluate(el => {
            const m = /inset\(([\d.]+)px/.exec(el.style.clipPath);
            return m ? el.getBoundingClientRect().top + Number(m[1]) : null;
        });
        const lb2 = (await layer.boundingBox())!;
        expect(clip).not.toBeNull();
        expect(clip!).toBeGreaterThanOrEqual(lb2.y + lb2.height - 1);
    });
});

test.describe('the Table view closes the detail (Milan 4 Dec 2026)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the panel and the larger detail go with a switch to the Table; back on the Timeline no detail opens again', async ({ page }) => {
        await openTimeline(page);
        await row(page, 'Hanna').locator('.tl-bar-rect').click();
        await expect(panelOf(page)).toBeVisible();
        await page.locator('#view-mode-table').click();
        await expect(page.locator('#table-container')).toBeVisible();
        await expect(page.locator('#tl-detail')).toHaveCount(0);
        expect(await detailId(page)).toBeNull();
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(row(page, 'Hanna')).toBeVisible();
        await expect(page.locator('#tl-detail')).toHaveCount(0);

        // The larger detail.
        await row(page, 'Hanna').locator('.tl-bar-rect').click();
        await panelOf(page).locator('[data-tld-act="big"]').click();
        await expect(bigOf(page)).toBeVisible();
        await page.locator('#view-mode-table').click();
        await expect(page.locator('#table-container')).toBeVisible();
        await expect(page.locator('#tl-detail')).toHaveCount(0);
        await expect(page.locator('body.tl-big-on')).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(row(page, 'Hanna')).toBeVisible();
        await expect(page.locator('#tl-detail')).toHaveCount(0);
        expect(await detailId(page)).toBeNull();
    });
});

test.describe('a tablet (1024)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('a long name in the Family section wraps in the panel; back / forward over the larger detail cover none of it', async ({ page }) => {
        await openTimeline(page);
        // A child of a couple: its parent's Family section lists it, here 38 letters without a break.
        const long = 'Bartolomejmaximiliankonstantinvelehrad';
        const parentName = await page.evaluate((long) => {
            const dm = window.Strom.DataManager;
            const persons = dm.getData().persons;
            const child = dm.getAllPersons().find(p => p.parentIds.some(par => (persons[par]?.parentIds.length ?? 0) > 0))!;
            dm.updatePerson(child.id, { firstName: long });
            window.Strom.TreeRenderer.render();
            return persons[child.parentIds[0]]!.firstName;
        }, long);
        await row(page, parentName).locator('.tl-bar-rect').click();
        const panel = panelOf(page);
        await expect(panel).toBeVisible();
        const who = panel.locator('[data-sec="fam"] .tld-who li', { hasText: long });
        await expect(who.first()).toBeVisible();
        for (const box of [panel.locator('.tld-body'), ...await who.all()]) {
            expect(await box.evaluate(el => el.scrollWidth - el.clientWidth), 'nothing wider than its box').toBeLessThanOrEqual(0);
        }

        // ↩ shows (a focus to go back from), then the larger detail: nothing of it under ↩.
        const ids = await page.evaluate(() => window.Strom.DataManager.getAllPersons().map(p => p.id));
        await page.evaluate(async (id) => { await window.Strom.TreeRenderer.setFocus(id); }, ids[1]);
        await page.evaluate(async (id) => { await window.Strom.TreeRenderer.setFocus(id); }, ids[2]);
        const back = page.locator('#focus-back-btn');
        await expect(back).toBeVisible();
        await panel.locator('[data-tld-act="big"]').click();
        const big = bigOf(page);
        await expect(big).toBeVisible();
        const covered = async () => page.evaluate(() => {
            const b = document.getElementById('focus-back-btn')!.getBoundingClientRect();
            const body = document.querySelector('#tree-container > section.tld-big .tld-big-body')!;
            // What the scroll box shows of it (its overflow clipped)
            const v = body.getBoundingClientRect();
            const top = Math.max(b.top, v.top), bottom = Math.min(b.bottom, v.bottom);
            const hits: string[] = [];
            for (const el of body.querySelectorAll<HTMLElement>('*')) {
                if (el.children.length > 0 || !el.textContent?.trim()) continue;
                for (const r of el.getClientRects()) {
                    const area = Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)) * Math.max(0, Math.min(r.bottom, bottom) - Math.max(r.top, top));
                    if (area > 0) hits.push(el.textContent.trim().slice(0, 30));
                }
            }
            return hits;
        });
        expect(await covered(), 'at the top').toEqual([]);
        await big.locator('.tld-big-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
        expect(await covered(), 'scrolled to the end').toEqual([]);
    });
});

test.describe('a phone upright (390, touch)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a tap on a line: the sheet at half height without a veil; a drag up the whole height, down half, down closes; × closes', async ({ page }) => {
        await openTimeline(page);
        const hanna = row(page, 'Hanna');
        const hannaId = await hanna.getAttribute('data-person-id');
        await hanna.locator('.tl-bar-rect').tap();
        const sheet = page.locator('.bottom-sheet.tld-sheet');
        await expect(sheet).toBeVisible();
        await expect(sheet).toHaveClass(/is-half/);
        // Its slide in done (a drag measures from where it stands).
        const settled = async (): Promise<void> => {
            let last = -1;
            await expect.poll(async () => {
                const y = Math.round((await sheet.boundingBox())?.y ?? -2);
                const still = y === last;
                last = y;
                return still;
            }, { intervals: [120] }).toBe(true);
        };
        await settled();
        expect(await detailId(page)).toBe(hannaId);
        // Half: the head and the main actions as rows; no veil over the axis.
        await expect(sheet.locator('[data-tld-act="big"]')).toBeVisible();
        await expect(sheet.locator('[data-tld-act="page"]')).toBeVisible();
        const veil = await page.locator('.tld-sheet-overlay').evaluate(el => getComputedStyle(el).backgroundColor);
        expect(veil === 'transparent' || /rgba\(0, 0, 0, 0\)/.test(veil)).toBe(true);
        // The open row above the sheet.
        const sb = (await sheet.boundingBox())!;
        await expect.poll(async () => {
            const r = await page.locator(`#timeline-container .timeline-bar.is-open[data-person-id="${hannaId}"] .tl-bar-rect`).boundingBox();
            return r ? r.y + r.height <= sb.y : false;
        }).toBe(true);
        const half = sb.height;

        const cdp = await page.context().newCDPSession(page);
        const drag = async (dy: number): Promise<void> => {
            const h = (await sheet.locator('.bottom-sheet-handle').boundingBox())!;
            const x = h.x + h.width / 2;
            const y0 = h.y + h.height / 2;
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] });
            for (let k = 1; k <= 6; k++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (dy * k) / 6 }] });
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        };
        // The handle drawn whole (not squeezed by the sheet's column).
        expect((await sheet.locator('.bottom-sheet-handle').boundingBox())!.height).toBeGreaterThanOrEqual(4);
        await drag(-160);
        await expect(sheet).toHaveClass(/is-full/);
        await expect.poll(async () => (await sheet.boundingBox())!.height).toBeGreaterThan(half + 100);
        await settled();
        // The whole height: the sections too.
        await expect(sheet.locator('.tld-sec').first()).toBeVisible();
        await drag(160);
        await expect(sheet).toHaveClass(/is-half/);
        await settled();
        await drag(160);
        await expect(sheet).toHaveCount(0);
        expect(await detailId(page)).toBeNull();

        // Again, and × closes it.
        await row(page, 'Hanna').locator('.tl-bar-rect').tap();
        await expect(sheet).toBeVisible();
        await sheet.locator('.tld-x').tap();
        await expect(sheet).toHaveCount(0);
        expect(await detailId(page)).toBeNull();
        // Nothing wider than the phone.
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });

    test('a switch to the Table closes the sheet; back on the Timeline no detail', async ({ page }) => {
        await openTimeline(page);
        await row(page, 'Hanna').locator('.tl-bar-rect').tap();
        const sheet = page.locator('.bottom-sheet.tld-sheet');
        await expect(sheet).toBeVisible();
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('table'));
        await expect(page.locator('#table-container')).toBeVisible();
        await expect(sheet).toHaveCount(0);
        expect(await detailId(page)).toBeNull();
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(row(page, 'Hanna')).toBeVisible();
        await expect(sheet).toHaveCount(0);
        await expect(page.locator('#tl-detail')).toHaveCount(0);
    });

    test('the bar on a phone: the chips under Scope, a long name cut, the chips\' × a 44 px target', async ({ page }) => {
        await openTimeline(page);
        const chip = page.locator('#timeline-toolbar .tl-chip[data-chip="focus"]');
        await expect(chip).toBeVisible();
        const scope = page.locator('#timeline-toolbar .timeline-scope-btn');
        const [sb, cb] = await Promise.all([scope.boundingBox(), chip.boundingBox()]);
        expect(cb!.y).toBeGreaterThanOrEqual(sb!.y + sb!.height - 1);
        const x = (await chip.locator('.tl-chip-x').boundingBox())!;
        expect(x.width).toBeGreaterThanOrEqual(44);
        expect(x.height).toBeGreaterThanOrEqual(44);
        const tb = page.locator('#timeline-toolbar');
        expect(await tb.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
        // A long name: cut with an ellipsis inside the bar, the × still whole.
        await page.evaluate(() => {
            const id = window.Strom.TreeRenderer.getFocusPersonId()!;
            window.Strom.DataManager.updatePerson(id as never, { firstName: 'Bartholomäus Maximilian Friedrich', lastName: 'Wolkenstein-Rodenegg' } as never);
            // Drawn anew with the new name.
            window.Strom.UI.setDisplayViewMode('tree');
            window.Strom.UI.setDisplayViewMode('timeline');
        });
        await expect(chip.locator('.tl-chip-name')).toContainText('Bartholomäus');
        const name = chip.locator('.tl-chip-name');
        expect(await name.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
        const [tb2, x2] = await Promise.all([tb.boundingBox(), chip.locator('.tl-chip-x').boundingBox()]);
        expect(x2!.x + x2!.width).toBeLessThanOrEqual(tb2!.x + tb2!.width + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
});

test.describe('a phone held sideways (844 × 390, touch)', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('a tap on a line: the panel on the right, 320 px, not a sheet; × closes it', async ({ page }) => {
        await openTimeline(page);
        await row(page, 'Hanna').locator('.tl-bar-rect').tap();
        const panel = panelOf(page);
        await expect(panel).toBeVisible();
        await expect(page.locator('.bottom-sheet.tld-sheet')).toHaveCount(0);
        const [pb, tc] = await Promise.all([panel.boundingBox(), page.locator('#timeline-container').boundingBox()]);
        expect(Math.round(pb!.width)).toBe(320);
        expect(Math.round(pb!.x + pb!.width)).toBe(844);
        expect(Math.round(tc!.x + tc!.width)).toBeLessThanOrEqual(Math.round(pb!.x) + 1);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(844);
        await panel.locator('.tld-x').tap();
        await expect(panel).toHaveCount(0);
    });

    test('the floating zoom column hides while the panel is open (not over the open row\'s chart) and comes back on close', async ({ page }) => {
        await openTimeline(page);
        const fz = page.locator('#tree-container > .tl-fzoom');
        await expect(fz).toBeVisible();
        await row(page, 'Hanna').locator('.tl-bar-rect').tap();
        const panel = panelOf(page);
        await expect(panel).toBeVisible();
        await expect(fz).toBeHidden();
        await panel.locator('.tld-x').tap();
        await expect(panel).toHaveCount(0);
        await expect(fz).toBeVisible();
    });
});
