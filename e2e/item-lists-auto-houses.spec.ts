import { test, expect, type Page } from '@playwright/test';
import { openApp, setHousesView } from './helpers.js';

/**
 * An automatic list of houses (spec 202) from its making to its freezing: made from a tile of the dialog New list, a
 * house comes and goes with what the tree says, nothing goes in or out by hand, Freeze and Keep by the rule, people →
 * houses → people through lists, a loop refused; the same on a phone and by the keyboard. Every name is invented.
 */

const person = (id: string, firstName: string, lastName: string, town: string, no: string) => ({
    id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
    birthPlace: town, birthAddress: `čp. ${no}`, birthDate: '1820', deathPlace: town, deathAddress: `čp. ${no}`, deathDate: '1880',
});
const PERSONS = {
    a: person('a', 'Radovan', 'Želvíř', 'Horní Lhotka', '12'),
    c: person('c', 'Čeněk', 'Krápala', 'Horní Lhotka', '3'),
    e: person('e', 'Vendelín', 'Šlapetný', 'Bělokamen', '7'),
};
const H12 = 'horni lhotka|12', H3 = 'horni lhotka|3', B7 = 'belokamen|7';

async function open(page: Page): Promise<void> {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await openApp(page);
    await page.evaluate(async (persons) => {
        const S = window.Strom;
        await S.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Želvíř');
        await S.TreeRenderer.setFocus('a' as never);
        S.DataManager.createPersonList({ name: 'Kin', dynamic: false, personIds: ['a', 'c'] as never[], sort: 'old' });
        S.DataManager.createItemList({ kind: 'houses', name: 'To visit' });
        S.UI.dismissUndoToast();
    }, PERSONS);
}

const lists = (page: Page) => page.locator('#person-lists-modal');
const form = (page: Page) => page.locator('#person-list-new');
const tile = (page: Page, opt: string) => form(page).locator(`.pln-opt[data-opt="${opt}"]`);
const run = (page: Page, id: string) => page.locator(`.pl-menu-item[data-run="${id}"]`);
const detail = (page: Page) => lists(page).locator('.pl-detail');
const row = (page: Page, name: string) => lists(page).locator('.pl-row', { has: page.locator('.pl-row-name').getByText(name, { exact: true }) });

/** The houses a list gives now, and whether it is kept by its rule, by the list's name. */
const live = (page: Page, name: string) => page.evaluate((name) => {
    const dm = window.Strom.DataManager;
    const l = dm.getItemLists('houses').find(x => x.name === name)!;
    return { auto: l.custom?.auto ?? null, houses: dm.liveItemList(l).houses!.map(h => h.house as string).sort() };
}, name);
/** The houses in the rows drawn. */
const shown = (page: Page): Promise<string[]> => lists(page).locator('.pl-item').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id ?? (e as HTMLElement).dataset.pid ?? '').sort());
const move = (page: Page, id: string, town: string, no: string) => page.evaluate(({ id, town, no }) => {
    window.Strom.DataManager.updatePerson(id as never, { birthPlace: town, birthAddress: `čp. ${no}`, deathPlace: town, deathAddress: `čp. ${no}` } as never);
    window.Strom.UI.dismissUndoToast();
}, { id, town, no });

/** New list › Houses › Houses of the people in a list (Kin) › Keep up to date › Create. */
async function create(page: Page, name: string): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showPersonLists());
    await lists(page).locator('.pl-new').first().click();
    await form(page).locator('[data-act="kind"][data-kind="houses"]').click();
    await tile(page, 'iList').locator('.pln-opt-label').click();
    await expect(tile(page, 'iList')).toHaveClass(/is-on/);
    await form(page).locator('[data-key="keep"]').click();
    await form(page).locator('#pln-name').fill(name);
    await form(page).locator('[data-act="create"]').click();
    await expect(form(page)).toHaveCount(0);
}

test.describe('a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('made from a tile; a house comes and goes with the tree; frozen, it stays; kept by the rule again', async ({ page }) => {
        await open(page);
        await create(page, 'Kin at home');
        await expect.poll(() => shown(page)).toEqual([H12, H3].sort());
        await expect(row(page, 'Kin at home').locator('.pl-row-meta')).toHaveText('Houses · 2 · automatic');
        await expect(row(page, 'Kin at home')).toHaveAttribute('aria-label', 'Kin at home, Houses, 2, automatic');
        await expect(detail(page).locator('.pl-rule')).toContainText('Kin');
        // By hand nothing goes in or out.
        await expect(detail(page).locator('.pl-x, .pl-handle, .pl-person-dots')).toHaveCount(0);

        // Another address of one of them: the open window shows it.
        await move(page, 'c', 'Bělokamen', '7');
        await expect.poll(() => shown(page)).toEqual([B7, H12]);

        // Freeze: the houses it has now stay whatever the tree says.
        await detail(page).locator('[data-act="menu-detail"]').click();
        await expect(run(page, 'keep-by-rule')).toHaveCount(0);
        await run(page, 'freeze').click();
        await expect.poll(() => live(page, 'Kin at home')).toEqual({ auto: false, houses: [B7, H12] });
        await move(page, 'c', 'Horní Lhotka', '3');
        await expect.poll(() => shown(page)).toEqual([B7, H12]);
        await expect(detail(page).locator('.pl-x')).toHaveCount(2);

        // Fill from the rule adds, Keep by the rule asks for the house the rule does not give.
        await detail(page).locator('[data-act="fill"]').click();
        await expect.poll(() => shown(page)).toEqual([B7, H12, H3].sort());
        await page.evaluate(() => window.Strom.UI.dismissUndoToast());
        await detail(page).locator('[data-act="menu-detail"]').click();
        await run(page, 'keep-by-rule').click();
        const ask = page.locator('#confirmation-modal');
        await expect(ask).toContainText('houses added by hand (1)');
        await ask.getByRole('button', { name: 'Keep by the rule' }).click();
        await expect.poll(() => live(page, 'Kin at home')).toEqual({ auto: true, houses: [H12, H3].sort() });
        await expect.poll(() => shown(page)).toEqual([H12, H3].sort());
    });

    test('"Add to list…" of a house offers the list filled by hand, not the automatic one', async ({ page }) => {
        await open(page);
        await create(page, 'Kin at home');
        await page.evaluate(() => { window.Strom.UI.closePersonLists(); window.Strom.UI.dismissUndoToast(); });
        await setHousesView(page, 'all');
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        const house = page.locator(`#houses-modal .house-row[data-house="${H12}"]`);
        await house.hover();
        await house.locator('.house-more-btn').click();
        await page.locator('.houses-menu [data-action="toList"]').click();
        const menu = page.locator('body > .tv-menu');
        await expect(menu.locator('.tv-menu-item', { hasText: 'To visit' })).toBeVisible();
        await expect(menu.locator('.tv-menu-item', { hasText: 'Kin at home' })).toHaveCount(0);
    });

    test('people → houses → people through lists; the loop is said and cannot be chosen; deleting names who uses it', async ({ page }) => {
        await open(page);
        await create(page, 'Kin at home');
        // The people who lived in the houses of the list: everybody of those houses.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const houses = dm.getItemLists('houses').find(l => l.name === 'Kin at home')!;
            const item = { t: 'cond', c: 'livedInHouseList', p: { listId: houses.id, listName: houses.name } };
            dm.createCustomPersonList({ name: 'Dwellers', custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [item] } } } as never);
            window.Strom.UI.dismissUndoToast();
        });
        const dwellers = row(page, 'Dwellers');
        await dwellers.click();
        await expect(lists(page).locator('.pl-person .pl-pname')).toHaveCount(2);
        // A new neighbour in one of the houses comes to the people; a house of Kin elsewhere brings its people.
        await move(page, 'e', 'Horní Lhotka', '12');
        await expect(lists(page).locator('.pl-person .pl-pname')).toHaveCount(3);

        // Back: the houses of the people of Dwellers would lead to themselves.
        await row(page, 'Kin at home').click();
        await detail(page).locator('[data-act="edit-rule"]').first().click();
        await expect(form(page)).toBeVisible();
        const pick = page.locator('.plr-menu');
        await form(page).locator('.plr-row[data-path="0"] [data-pc="list"]').click();
        const loop = pick.locator('.pl-menu-item', { hasText: 'Dwellers' });
        await expect(loop).toHaveAttribute('aria-disabled', 'true');
        await expect(loop).toContainText('would make a loop: Kin at home → Dwellers → Kin at home');
        await page.keyboard.press('Escape');
        await form(page).locator('[data-act="cancel"]').first().click();
        await expect(form(page)).toHaveCount(0);
        expect(await live(page, 'Kin at home')).toEqual({ auto: true, houses: [H12, H3].sort() });

        // Deleting it says which list leads to it, whatever its kind; then that list misses it.
        await detail(page).locator('[data-act="menu-detail"]').click();
        await run(page, 'delete').click();
        const ask = page.locator('#confirmation-modal');
        await expect(ask).toContainText('Used by: Dwellers');
        await ask.getByRole('button', { name: 'Delete' }).click();
        await expect(row(page, 'Kin at home')).toHaveCount(0);
        await expect(dwellers.locator('.pl-row-meta')).toHaveClass(/is-warn/);
    });

    test('by the keyboard: the kind, the tile, Keep up to date, Create, then ⋯ › Freeze', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        await lists(page).locator('.pl-new').first().focus();
        await page.keyboard.press('Enter');
        await expect(form(page).locator('#pln-name')).toBeFocused();
        await form(page).locator('[data-act="kind"][data-kind="houses"]').focus();
        await page.keyboard.press('Enter');
        await expect(form(page).locator('[data-act="kind"][data-kind="houses"]')).toBeFocused();
        // The tiles are one group: arrows go through them.
        await form(page).locator('.pln-opt[data-opt="empty"] input, .pln-opt[data-opt="empty"][tabindex]').first().focus();
        for (let i = 0; i < 6 && !(await tile(page, 'iList').evaluate(e => e.classList.contains('is-on'))); i++) await page.keyboard.press('ArrowDown');
        await expect(tile(page, 'iList')).toHaveClass(/is-on/);
        await form(page).locator('[data-key="keep"]').focus();
        await page.keyboard.press('Space');
        await form(page).locator('#pln-name').fill('Kin at home');
        await page.keyboard.press('Enter');
        await expect(form(page)).toHaveCount(0);
        expect(await live(page, 'Kin at home')).toEqual({ auto: true, houses: [H12, H3].sort() });
        await detail(page).locator('[data-act="menu-detail"]').focus();
        await page.keyboard.press('Enter');
        for (let i = 0; i < 8 && !(await run(page, 'freeze').evaluate(e => e === document.activeElement)); i++) await page.keyboard.press('ArrowDown');
        await expect(run(page, 'freeze')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await live(page, 'Kin at home')).auto).toBe(false);
    });
});

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('made, followed and frozen the same; nothing overflows', async ({ page }) => {
        await open(page);
        await create(page, 'The houses of all our kin at home');
        const name = 'The houses of all our kin at home';
        await expect.poll(() => shown(page)).toEqual([H12, H3].sort());
        const fits = () => page.evaluate(() => {
            const el = document.querySelector<HTMLElement>('#person-lists-modal .pl-detail')!;
            return document.documentElement.scrollWidth <= 390 && el.scrollWidth <= el.clientWidth;
        });
        expect(await fits()).toBe(true);
        await expect(detail(page).locator('.pl-x, .pl-handle')).toHaveCount(0);
        await move(page, 'c', 'Bělokamen', '7');
        await expect.poll(() => shown(page)).toEqual([B7, H12]);
        await detail(page).locator('[data-act="menu-detail"]').click();
        // The menu is a sheet here.
        await page.getByRole('menuitem', { name: /^Freeze/ }).click();
        await expect.poll(() => live(page, name)).toEqual({ auto: false, houses: [B7, H12] });
        expect(await fits()).toBe(true);
    });
});
