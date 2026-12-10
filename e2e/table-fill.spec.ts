import { test, expect, Page } from '@playwright/test';
import { card, openApp } from './helpers.js';

/**
 * Spec 178 §16: rows of the People table selected together (Shift + click a
 * range, Cmd / Ctrl + click one row in or out) and "Fill in for the
 * selected…": the status line "{n} selected · Fill in for the selected… ·
 * Clear selection", the row menu's item, the dialog's preview (only empty
 * cells: the filled ones kept and said so), the write as one undo step, the
 * selection kept. A phone selects no rows: ⋯ "Fill in for the rows of the
 * filter…" opens the same dialog as a full-height sheet. Invented data.
 */

const person = (id: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });

const PERSONS = {
    a: person('a', 'Ivar', 'Ostrovid', { birthDate: '1850' }),
    b: person('b', 'Lena', 'Ostrovid', { gender: 'female', birthDate: '1852' }),
    c: person('c', 'Tor', 'Lindvik', { birthDate: '1854', birthPlace: 'Velmora' }),
    d: person('d', 'Siv', 'Norhamn', { gender: 'female', birthDate: '1856' }),
    e: person('e', 'Aud', 'Berghall', { birthDate: '1858' }),
};

const tv = (page: Page, sel: string) => page.locator(`#table-container ${sel}`);
const bodyRows = (page: Page) => tv(page, '.tv-body .tv-row[data-key^="p:"]');
const personOf = (page: Page, id: string) => page.evaluate((pid) => window.Strom.DataManager.getPerson(pid as never), id);
const birthPlaces = (page: Page) => page.evaluate(() => ['a', 'b', 'c', 'd', 'e'].map(id => window.Strom.DataManager.getPerson(id as never)?.birthPlace ?? null));

/** A body cell of a row by its column's id. */
async function cell(page: Page, key: string, colId: string) {
    const head = tv(page, '.tv-headrow [data-col]');
    const ids = await head.evaluateAll(els => els.map(el => (el as HTMLElement).dataset.col ?? ''));
    const at = ids.indexOf(colId);
    expect(at, colId).toBeGreaterThanOrEqual(0);
    const index = await head.nth(at).getAttribute('aria-colindex');
    return tv(page, `.tv-body .tv-row[data-key="${key}"] [aria-colindex="${index}"]`);
}

async function openTable(page: Page, phone = false): Promise<void> {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await openApp(page);
    await page.evaluate(async (persons) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Ostrovid');
        await window.Strom.TreeRenderer.setFocus('a' as never);
    }, PERSONS);
    await expect(card(page, 'Ivar')).toBeVisible();
    if (phone) await page.locator('#bb-view-table').tap();
    else await page.locator('#view-mode-table').click();
    await expect(tv(page, '.tv-status-count')).toHaveText('5 of 5 people');
}

test.describe('desktop (1440)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Shift + click selects three rows; their birthplace filled where empty, in one undo step', async ({ page }) => {
        await openTable(page);
        const keys = await bodyRows(page).evaluateAll(els => els.map(el => (el as HTMLElement).dataset.key!));
        // Three rows around the one with a birthplace (Lindvik): two of them get it.
        const at = keys.indexOf('p:c');
        const from = Math.max(0, Math.min(at - 1, keys.length - 3));
        const three = keys.slice(from, from + 3);
        expect(three).toContain('p:c');

        await (await cell(page, three[0], 'bDate')).click();
        await (await cell(page, three[2], 'bDate')).click({ modifiers: ['Shift'] });
        for (const k of keys) {
            await expect(tv(page, `.tv-body .tv-row[data-key="${k}"]`)).toHaveAttribute('aria-selected', String(three.includes(k)));
        }
        const sel = tv(page, '.tv-status-sel');
        await expect(sel).toBeVisible();
        await expect(sel.locator('.tv-status-sel-n')).toHaveText('3 selected');
        await expect(sel.getByRole('button', { name: 'Fill in for the selected…' })).toBeVisible();
        // No text selected between the two clicks.
        expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');

        // The row menu of one of them: Fill in for the selected (3)…, the column the menu was opened on first.
        await (await cell(page, three[1], 'bPlace')).click({ button: 'right' });
        await page.locator('.tv-menu .tv-menu-label', { hasText: 'Fill in for the selected (3)…' }).click();
        const dlg = page.getByRole('dialog', { name: 'Fill in for the selected' });
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('.tv-fill-sub')).toHaveText('3 selected people');
        await expect(dlg.locator('#tv-fill-col')).toHaveValue('bPlace');
        await expect(dlg.locator('#tv-fill-value')).toBeFocused();
        await expect(dlg.locator('#tv-fill-value')).toHaveAttribute('enterkeyhint', 'done');
        await expect(dlg.locator('#tv-fill-value')).toHaveAttribute('autocapitalize', 'words');
        await expect(dlg.locator('#tv-fill-value')).toHaveAttribute('list', 'places-datalist');
        const apply = dlg.locator('[data-fill="apply"]');
        await expect(apply).toBeDisabled();
        await expect(dlg.locator('[data-fill-mode="empty"]')).toHaveAttribute('aria-pressed', 'true');

        await dlg.locator('#tv-fill-value').fill('Kestrow');
        await expect(dlg.locator('.tv-fill-count')).toHaveText('Changes for 2 people');
        await expect(dlg.locator('.tv-fill-row.is-dim')).toHaveText(['Tor Lindvik (filled, not overwritten)']);
        await expect(dlg.locator('.tv-fill-row:not(.is-dim)').first()).toContainText('— → Kestrow');
        // Overwrite filled too: three; back to only empty.
        await dlg.locator('[data-fill-mode="all"]').click();
        await expect(apply).toHaveText('Fill in for 3 people');
        await dlg.locator('[data-fill-mode="empty"]').click();
        await expect(apply).toHaveText('Fill in for 2 people');
        await apply.click();
        await expect(dlg).toHaveCount(0);

        const expected = ['a', 'b', 'c', 'd', 'e'].map(id => (id === 'c' ? 'Velmora' : three.includes(`p:${id}`) ? 'Kestrow' : null));
        expect(await birthPlaces(page)).toEqual(expected);
        await expect(page.locator('.undo-toast')).toContainText('filling in the birthplace for 2 people');
        // The selection stays.
        await expect(sel.locator('.tv-status-sel-n')).toHaveText('3 selected');

        // One undo takes both back.
        await page.keyboard.press('ControlOrMeta+z');
        await expect.poll(() => birthPlaces(page)).toEqual([null, null, 'Velmora', null, null]);

        // Cmd / Ctrl + click takes a row out; Clear selection leaves the selected row alone.
        await (await cell(page, three[0], 'bDate')).click({ modifiers: ['ControlOrMeta'] });
        await expect(sel.locator('.tv-status-sel-n')).toHaveText('2 selected');
        await expect(tv(page, `.tv-body .tv-row[data-key="${three[0]}"]`)).toHaveAttribute('aria-selected', 'false');
        await sel.getByRole('button', { name: 'Clear selection' }).click();
        await expect(sel).toBeHidden();
        await expect(tv(page, '.tv-body .tv-row[aria-selected="true"]')).toHaveCount(1);
    });

    test('Escape in the dialog cancels: nothing written, the dialog gone', async ({ page }) => {
        await openTable(page);
        const keys = await bodyRows(page).evaluateAll(els => els.map(el => (el as HTMLElement).dataset.key!));
        await (await cell(page, keys[0], 'bDate')).click();
        await (await cell(page, keys[1], 'bDate')).click({ modifiers: ['Shift'] });
        await tv(page, '.tv-status-sel').getByRole('button', { name: 'Fill in for the selected…' }).click();
        const dlg = page.getByRole('dialog', { name: 'Fill in for the selected' });
        await dlg.locator('#tv-fill-value').fill('Kestrow');
        await page.keyboard.press('Escape');
        await expect(dlg).toHaveCount(0);
        expect(await birthPlaces(page)).toEqual([null, null, 'Velmora', null, null]);
        // The table and its selection are still there.
        await expect(tv(page, '.tv-status-sel-n')).toHaveText('2 selected');
    });
});

test.describe('phone (390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('⋯ "Fill in for the rows of the filter…": a full-height sheet for the rows the search shows', async ({ page }) => {
        await openTable(page, true);
        await tv(page, '.tv-search-q').fill('Ostrovid');
        await expect(tv(page, '.tv-status-count')).toHaveText('2 of 5 people');
        // No rows selected together on a phone.
        await expect(tv(page, '.tv-status-sel')).toBeHidden();
        await tv(page, '.tv-more-menu-btn').tap();
        await page.locator('.bottom-sheet-menu .bottom-sheet-item', { hasText: 'Fill in for the rows of the filter…' }).tap();
        const dlg = page.getByRole('dialog', { name: 'Fill in for the rows of the filter' });
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('.tv-fill-sub')).toHaveText('All rows of the filter (2)');
        const box = (await dlg.boundingBox())!;
        expect(Math.round(box.height)).toBeGreaterThanOrEqual(840);
        await dlg.locator('#tv-fill-col').selectOption('res');
        await dlg.locator('#tv-fill-value').fill('Velmora');
        const apply = dlg.locator('[data-fill="apply"]');
        await expect(apply).toHaveText('Fill in for 2 people');
        // The primary on top of Cancel, each the whole width (§19).
        const [ab, cb] = [(await apply.boundingBox())!, (await dlg.locator('.buttons [data-fill="cancel"]').boundingBox())!];
        expect(ab.y).toBeLessThan(cb.y);
        expect(ab.height).toBeGreaterThanOrEqual(44);
        expect(Math.abs(ab.width - cb.width)).toBeLessThan(2);
        await apply.tap();
        await expect(dlg).toHaveCount(0);
        for (const id of ['a', 'b']) {
            const ev = (await personOf(page, id))!.events?.filter(e => e.type === 'residence') ?? [];
            expect(ev.map(e => e.place)).toEqual(['Velmora']);
        }
        expect((await personOf(page, 'd'))!.events ?? []).toEqual([]);
    });
});
