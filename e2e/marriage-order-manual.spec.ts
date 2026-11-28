import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, card, importAsNewTree } from './helpers.js';

/**
 * The order of marriages set by hand in Relationships › Partners (spec 152
 * §1, §3, §4, §6): Josef Ostružina with three wives — data order 1908,
 * undated, 1866 — numbered in the order of the marriages, moved with ↑ ↓ in
 * the panel's session (the typed values kept, the focus on the arrow, the new
 * place read out), the state and "By dates", the quiet note and dots of a
 * clash with the dates, Save as one step back, Cancel taking it back, a
 * locked person without arrows, one union without any of it, a new partner at
 * the end of an order set by hand. Invented data.
 */

interface Opts { manual?: string[]; locked?: boolean; single?: boolean }

async function setup(page: Page, opts: Opts = {}): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    const p = (id: string, extra: Record<string, unknown>) => ({
        id, gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
    });
    const unions = opts.single ? ['u1'] : opts.manual ?? ['u2', 'u3', 'u1'];
    await importAsNewTree(page, {
        persons: {
            j: p('j', { firstName: 'Josef', lastName: 'Ostružina', gender: 'male', birthDate: '1841', partnerships: unions,
                ...(opts.manual ? { marriageOrderManual: true } : {}), ...(opts.locked ? { isLocked: true } : {}) }),
            a: p('a', { firstName: 'Anna', lastName: 'Kmínková', birthDate: '1845', partnerships: ['u1'] }),
            ...(opts.single ? {} : {
                m: p('m', { firstName: 'Marie', lastName: 'Pomněnková', birthDate: '1870', partnerships: ['u2'] }),
                t: p('t', { firstName: 'Terezie', lastName: 'Jeřabinová', birthDate: '1850', partnerships: ['u3'] }),
            }),
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'j', person2Id: 'a', status: 'married', childIds: [], startDate: '1866-02-14' },
            ...(opts.single ? {} : {
                u2: { id: 'u2', person1Id: 'j', person2Id: 'm', status: 'married', childIds: [], startDate: '1908' },
                u3: { id: 'u3', person1Id: 'j', person2Id: 't', status: 'married', childIds: [] },
            }),
        },
    }, 'Ostružinovi');
    await page.evaluate(() => {
        window.Strom.TreeRenderer.setFocus('j' as never);
        window.Strom.UI.showRelationshipsPanel('j' as never);
    });
    await expect(panel(page)).toBeVisible();
}

const panel = (page: Page) => page.locator('#relationships-modal');
const items = (page: Page) => panel(page).locator('.rel-item.mo-item');
const item = (page: Page, name: string) => items(page).filter({ hasText: name });
const up = (row: Locator) => row.locator('button[data-mo-dir="up"]');
const down = (row: Locator) => row.locator('button[data-mo-dir="down"]');

/** The partners' heads as "number name". */
async function heads(page: Page): Promise<string[]> {
    return items(page).evaluateAll(els => els.map(el =>
        `${el.querySelector('.mo-n')?.textContent ?? ''} ${el.querySelector('.mo-name')?.textContent ?? ''}`.trim()));
}

const stored = (page: Page) => page.evaluate(() => {
    const j = window.Strom.DataManager.getData().persons['j' as never] as { partnerships: string[]; marriageOrderManual?: boolean };
    return { order: j.partnerships, manual: j.marriageOrderManual ?? false };
});

/** The number on a wife's card in the tree ("1st"). */
const pillNumber = (page: Page, name: string) => card(page, name).locator('.union-order-pill .uo-num').first();

test.describe('order of marriages in Relationships (spec 152)', () => {
    test('by dates: numbered in the order of the marriages, the undated one last; ↑ ↓ move it, Save is one step back', async ({ page }) => {
        await setup(page);
        expect(await heads(page)).toEqual(['1st Anna Kmínková', '2nd Marie Pomněnková', '3rd Terezie Jeřabinová']);
        const head = panel(page).locator('.mo-head');
        await expect(head.locator('.mo-state')).toHaveText('Order: by dates');
        await expect(head.locator('.mo-bydates')).toHaveCount(0);
        await expect(up(item(page, 'Anna'))).toBeDisabled();
        await expect(down(item(page, 'Terezie'))).toBeDisabled();
        await expect(item(page, 'Marie').locator('.mo-name')).toHaveAttribute('title', 'Marie Pomněnková');

        // Something typed in a union's fields stays through a move.
        await item(page, 'Marie').locator('xpath=following-sibling::textarea[contains(@class,"partnership-note")][1]').fill('podruhé ženatý');

        // Marie up to the first place: the state by hand, the clash with the dates told quietly.
        await up(item(page, 'Marie')).click();
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Terezie Jeřabinová']);
        // ↑ is now the end one: the focus goes to ↓ of the same union.
        await expect(up(item(page, 'Marie'))).toBeDisabled();
        await expect(down(item(page, 'Marie'))).toBeFocused();
        await expect(panel(page).locator('.mo-live')).toHaveText('Marie Pomněnková: 1 of 3');
        await expect(head.locator('.mo-state')).toHaveText('Order: arranged by hand');
        await expect(head.locator('.mo-bydates')).toBeVisible();
        await expect(panel(page).locator('.mo-note')).toHaveText('The order does not match the wedding dates.');
        await expect(item(page, 'Marie').locator('.mo-dot')).toHaveAttribute('aria-label', 'The order does not match the wedding dates.');
        await expect(item(page, 'Anna').locator('.mo-dot')).toHaveCount(1);
        await expect(item(page, 'Terezie').locator('.mo-dot')).toHaveCount(0);
        await expect(panel(page).locator('textarea.partnership-note[data-partnership-id="u2"]')).toHaveValue('podruhé ženatý');
        // The note and the grid moved with their union.
        await expect(item(page, 'Marie').locator('xpath=following-sibling::div[contains(@class,"partnership-grid")][1]'))
            .toHaveAttribute('data-partnership-id', 'u2');
        // Nothing stored before Save.
        expect(await stored(page)).toEqual({ order: ['u2', 'u3', 'u1'], manual: false });

        await panel(page).getByRole('button', { name: 'Save' }).click();
        await expect(panel(page)).toBeHidden();
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: true });
        await expect(pillNumber(page, 'Marie')).toHaveText('1st');
        await expect(pillNumber(page, 'Anna')).toHaveText('2nd');
        expect(await page.evaluate(() => window.Strom.DataManager.getData().partnerships['u2' as never]))
            .toMatchObject({ note: 'podruhé ženatý' });

        // One step back takes both, the order and the note.
        await page.locator('#toolbar-undo-btn').click();
        await expect.poll(() => stored(page)).toEqual({ order: ['u2', 'u3', 'u1'], manual: false });
        expect(await page.evaluate(() => window.Strom.DataManager.getData().partnerships['u2' as never]))
            .not.toMatchObject({ note: 'podruhé ženatý' });
        await expect(pillNumber(page, 'Anna')).toHaveText('1st');
    });

    test('only the order moved: the step is named after it; the keyboard keeps the focus on the arrow', async ({ page }) => {
        await setup(page);
        await down(item(page, 'Anna')).focus();
        await page.keyboard.press('Enter');
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Terezie Jeřabinová']);
        await expect(down(item(page, 'Anna'))).toBeFocused();
        await page.keyboard.press('Space');
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Terezie Jeřabinová', '3rd Anna Kmínková']);
        await expect(up(item(page, 'Anna'))).toBeFocused();
        await expect(panel(page).locator('.mo-live')).toHaveText('Anna Kmínková: 3 of 3');
        await panel(page).getByRole('button', { name: 'Save' }).click();
        await expect(panel(page)).toBeHidden();
        expect(await page.evaluate(() => window.Strom.DataManager.lastUndoDescription())).toMatch(/^Order of marriages: Josef Ostružina/);
    });

    test('Cancel takes the order back: the unsaved changes are asked about', async ({ page }) => {
        await setup(page);
        await up(item(page, 'Terezie')).click();
        await panel(page).getByRole('button', { name: 'Cancel' }).click();
        const confirm = page.locator('#confirmation-modal');
        await expect(confirm).toHaveClass(/active/);
        await confirm.locator('#confirm-discard-btn').click();
        await expect(panel(page)).toBeHidden();
        expect(await stored(page)).toEqual({ order: ['u2', 'u3', 'u1'], manual: false });
        // Opened again: as stored.
        await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('j' as never));
        expect(await heads(page)).toEqual(['1st Anna Kmínková', '2nd Marie Pomněnková', '3rd Terezie Jeřabinová']);
        await expect(panel(page).locator('.mo-state')).toHaveText('Order: by dates');
    });

    test('"By dates" puts the order by dates back, the focus on the state; Save clears the mark', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'] });
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Terezie Jeřabinová']);
        await expect(panel(page).locator('.mo-note')).toBeVisible();
        await panel(page).locator('.mo-bydates').click();
        expect(await heads(page)).toEqual(['1st Anna Kmínková', '2nd Marie Pomněnková', '3rd Terezie Jeřabinová']);
        await expect(panel(page).locator('.mo-state')).toHaveText('Order: by dates');
        await expect(panel(page).locator('.mo-state')).toBeFocused();
        await expect(panel(page).locator('.mo-bydates')).toHaveCount(0);
        await expect(panel(page).locator('.mo-note')).toHaveCount(0);
        await expect(panel(page).locator('.mo-dot')).toHaveCount(0);
        await panel(page).getByRole('button', { name: 'Save' }).click();
        await expect(panel(page)).toBeHidden();
        // The list stays, the mark goes.
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: false });
    });

    test('a date typed in the session counts for the clash', async ({ page }) => {
        await setup(page, { manual: ['u1', 'u3', 'u2'] });
        await expect(panel(page).locator('.mo-note')).toHaveCount(0);
        const date = panel(page).locator('.partnership-start-date[data-partnership-id="u1"]');
        await date.fill('1910');
        await date.press('Tab');
        await expect(panel(page).locator('.mo-note')).toBeVisible();
        await expect(item(page, 'Anna').locator('.mo-dot')).toHaveCount(1);
        await expect(item(page, 'Marie').locator('.mo-dot')).toHaveCount(1);
        // By hand nothing moves under the typing.
        expect(await heads(page)).toEqual(['1st Anna Kmínková', '2nd Terezie Jeřabinová', '3rd Marie Pomněnková']);
    });

    test('a locked person: the numbers and the state, no arrows and no "By dates"', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'], locked: true });
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Terezie Jeřabinová']);
        await expect(panel(page).locator('.mo-state')).toHaveText('Order: arranged by hand');
        await expect(panel(page).locator('.mo-move')).toHaveCount(0);
        await expect(panel(page).locator('.mo-bydates')).toHaveCount(0);
    });

    test('one union: no number, no arrows, no state', async ({ page }) => {
        await setup(page, { single: true });
        await expect(panel(page).locator('.rel-item').filter({ hasText: 'Anna' })).toBeVisible();
        await expect(items(page)).toHaveCount(0);
        await expect(panel(page).locator('.mo-head, .mo-move, .mo-state')).toHaveCount(0);
    });

    test('a new partner of an order set by hand goes at the end, told so, its arrows usable at once', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'] });
        await panel(page).locator('.rel-add-btn[data-rel-type="partner"]').click();
        const rel = page.locator('#relation-modal');
        await expect(rel).toBeVisible();
        await rel.locator('#rel-firstname').fill('Eva');
        await rel.locator('#rel-lastname').fill('Sasanková');
        await rel.locator('#rel-gender').selectOption('female');
        await rel.locator('#rel-submit-btn').click();
        await expect(rel).toBeHidden();
        await expect(panel(page)).toBeVisible();
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Terezie Jeřabinová', '4th Eva Sasanková']);
        const added = item(page, 'Eva').locator('xpath=following-sibling::*[1]');
        await expect(added).toHaveClass(/mo-added/);
        await expect(added).toHaveText('Added at the end of the order set by hand.');
        await up(item(page, 'Eva')).click();
        expect(await heads(page)).toEqual(['1st Marie Pomněnková', '2nd Anna Kmínková', '3rd Eva Sasanková', '4th Terezie Jeřabinová']);
        await panel(page).getByRole('button', { name: 'Save' }).click();
        await expect(panel(page)).toBeHidden();
        const s = await stored(page);
        expect(s.manual).toBe(true);
        expect(s.order.slice(0, 2)).toEqual(['u2', 'u1']);
        expect(s.order[3]).toBe('u3');
    });
});
