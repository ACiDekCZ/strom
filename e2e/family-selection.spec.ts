import { test, expect, type Page, type Locator } from '@playwright/test';
import { openApp, card, seedTree, type SeedPerson } from './helpers.js';

/**
 * A person's family as the window's selection outside the Timeline's detail
 * (spec 164 K2.1–K2.4, §5–§10): Selection ▾ › Family of a person and its
 * block (the circle's − / +, Edit… in a dialog of its own, own axes shown as
 * "custom", − / + from them back to a circle), Save as list with the same
 * people in the Table as on the axis, the person menu's ◎ Select › Family,
 * Family on top of the person page's ⋯, the phone's Scope sheet (the family
 * among the selections to change to, its block), and a family whose person
 * is deleted (the axis back to its scope from before, in another window too).
 *
 * Marie Lísková (1850–1910): parents Jan and Anna, brother Petr, husband
 * Karel Bramborník, son Tomáš (circle 1: 6 people with her); grandfather
 * Vojtěch, nephew Luděk, grandson Ota (circle 2: 9); Karel's mother Hedvika
 * outside her circles.
 */
const PEOPLE: Record<string, SeedPerson> = {
    marie: { firstName: 'Marie', lastName: 'Lísková', gender: 'female', birthDate: '1850', deathDate: '1910', parents: ['jan', 'anna'], partners: ['karel'] },
    jan: { firstName: 'Jan', lastName: 'Lísek', gender: 'male', birthDate: '1820', deathDate: '1881', parents: ['vojtech'], partners: ['anna'] },
    anna: { firstName: 'Anna', lastName: 'Lísková', gender: 'female', birthDate: '1825', deathDate: '1895' },
    vojtech: { firstName: 'Vojtěch', lastName: 'Lísek', gender: 'male', birthDate: '1790', deathDate: '1860' },
    petr: { firstName: 'Petr', lastName: 'Lísek', gender: 'male', birthDate: '1848', deathDate: '1900', parents: ['jan', 'anna'] },
    karel: { firstName: 'Karel', lastName: 'Bramborník', gender: 'male', birthDate: '1845', deathDate: '1905', parents: ['hedvika'] },
    hedvika: { firstName: 'Hedvika', lastName: 'Bramborníková', gender: 'female', birthDate: '1820', deathDate: '1890' },
    tomas: { firstName: 'Tomáš', lastName: 'Bramborník', gender: 'male', birthDate: '1875', deathDate: '1940', parents: ['karel', 'marie'] },
    ludek: { firstName: 'Luděk', lastName: 'Lísek', gender: 'male', birthDate: '1880', deathDate: '1950', parents: ['petr'] },
    ota: { firstName: 'Ota', lastName: 'Bramborník', gender: 'male', birthDate: '1900', deathDate: '1970', parents: ['tomas'] },
};
const RING1 = ['anna', 'jan', 'karel', 'marie', 'petr', 'tomas'];
const RING2 = [...RING1, 'ludek', 'ota', 'vojtech'].sort();

/** The tree in the Family view, focused on Marie. */
async function setup(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE, 'Lísek', 'marie');
    await expect(card(page, 'Marie')).toBeVisible();
}

const host = (page: Page): Locator => page.locator('#view-rod-picker');
const pill = (page: Page): Locator => page.locator('#evidence-pill');
const hit = (page: Page, id: string): Locator => page.locator(`#tree-canvas .person-card.evidence-hit[data-id="${id}"]`);
const dialog = (page: Page): Locator => page.locator('#family-axes-modal');
const bars = (page: Page): Locator => page.locator('#timeline-container .timeline-bar:not(.is-pinned)');
const barIds = (page: Page): Promise<string[]> => bars(page).evaluateAll(els => els.map(e => (e as HTMLElement).dataset.personId!).sort());
const tv = (page: Page, sel: string): Locator => page.locator(`#table-container ${sel}`);
const tableIds = (page: Page): Promise<string[]> => tv(page, '.tv-body .tv-row[data-key]')
    .evaluateAll(els => els.map(e => (e as HTMLElement).dataset.key!.replace(/^p:/, '')).sort());
/** The main window's selection as its tree remembers it. */
const selRef = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    return (S.SettingsManager.getSelectionForTree(S.DataManager.getCurrentTreeId()) as { ref: Record<string, unknown> } | null)?.ref ?? null;
});

async function openPicker(page: Page): Promise<Locator> {
    await host(page).locator('.sp-rodpick-btn').click();
    const pop = host(page).locator('.sp-rodpick-pop');
    await expect(pop).toBeVisible();
    return pop;
}

test.describe('the family of a person as the window\'s selection, a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Selection ▾ › Family of a person highlights circle 1; the block\'s − / + change the circle in place', async ({ page }) => {
        await setup(page);
        let pop = await openPicker(page);
        // The row of the person in focus, before Ancestors and Descendants (spec 164 §6).
        await expect(pop.locator('li[data-sec="focus"][data-sel]').first()).toHaveAttribute('data-sel', 'fam:marie');
        const row = pop.locator('li[data-sec="focus"][data-sel="fam:marie"]');
        await expect(row).toContainText('Family of Marie Lísková');
        await expect(row).toContainText('circle 1');
        await row.locator('button').click();
        await expect(pop).toBeHidden();
        await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText('Marie Lísková');
        for (const id of RING1) await expect(hit(page, id), id).toBeVisible();
        await expect(hit(page, 'hedvika')).toHaveCount(0);

        pop = await openPicker(page);
        const block = pop.locator('.sp-selpick-cur');
        await expect(block).toContainText('Window selection');
        await expect(block.locator('b')).toHaveText('Marie Lísková');
        await expect(block.locator('.sp-selpick-cur-c')).toHaveText('· 6 people');
        const value = block.locator('.ring .depth-stepper-value');
        await expect(value).toHaveText('1');
        await expect(block.locator('[data-ring-step="-1"]')).toBeDisabled();
        await expect(block.locator('.ring-add')).toHaveText('Closest family');
        await block.locator('[data-ring-step="1"]').click();
        // The block drawn again in place, the choice open, the focus kept on +.
        await expect(pop).toBeVisible();
        await expect(pop.locator('.sp-selpick-cur .ring .depth-stepper-value')).toHaveText('2');
        await expect(pop.locator('.sp-selpick-cur .sp-selpick-cur-c')).toHaveText('· 9 people');
        await expect(pop.locator('.sp-selpick-cur [data-ring-step="1"]')).toBeFocused();
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'marie', ring: 2 });
        await pop.locator('.sp-selpick-cur [data-ring-step="-1"]').click();
        await expect(pop.locator('.sp-selpick-cur .ring .depth-stepper-value')).toHaveText('1');
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'marie' });
    });

    test('Edit…: the axes in a dialog; own axes show "custom", − / + from them jump to a circle', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.selectPersonFamily('marie' as never, { ring: 1 }, 'picker'));
        const pop = await openPicker(page);
        await pop.locator('.sp-selpick-cur .sp-selpick-edit').click();
        const d = dialog(page);
        await expect(d).toBeVisible();
        await expect(d.locator('#fam-dlg-title')).toHaveText('Edit the family');
        await expect(d.locator('.plr-ring [data-v="1"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(d.locator('.fam-dlg-n')).toContainText('6');
        // On a circle its generations are muted; an axis set by hand leaves the circle for its axes.
        await expect(d.locator('.plr-stb[data-pc="up"][data-v="1"]')).toHaveAttribute('aria-disabled', 'true');
        await d.locator('.sel-opt[data-pc="spouses"][data-v="spouses"]').click();
        await expect(d.locator('.plr-ring [aria-pressed="true"]')).toHaveCount(0);
        await expect(d.locator('.fam-dlg-n')).toContainText('6');
        // Up one generation more: the grandparents too.
        await d.locator('.plr-stb[data-pc="up"][data-v="1"]').click();
        await expect(d.locator('.fam-dlg-n')).toContainText('7');
        await d.locator('[data-act="apply"]').click();
        await expect(d).toBeHidden();
        const ref = await selRef(page);
        expect(ref?.kind).toBe('family');
        expect(ref?.axes).toBeTruthy();
        expect(ref?.ring).toBeUndefined();
        await expect(hit(page, 'vojtech')).toBeVisible();

        const again = await openPicker(page);
        const block = again.locator('.sp-selpick-cur');
        await expect(block.locator('.ring .depth-stepper-value')).toHaveText('custom');
        await expect(block.locator('.sp-selpick-cur-c')).toHaveText('· 7 people');
        // + : the smallest circle holding them all (Vojtěch is in circle 2).
        await block.locator('[data-ring-step="1"]').click();
        await expect(again.locator('.sp-selpick-cur .ring .depth-stepper-value')).toHaveText('2');
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'marie', ring: 2 });
    });

    test('Save as list: the list has the rule and its name; the Table in it shows the people of the axis', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.selectPersonFamily('marie' as never, { ring: 2 }, 'picker'));
        const pop = await openPicker(page);
        await pop.locator('.sp-selpick-save').click();
        const modal = page.locator('.pln-modal');
        await expect(modal).toBeVisible();
        await expect(modal.locator('#pln-name')).toHaveValue('Family – Marie Lísková · circle 2');
        await modal.locator('[data-act="create"]').click();
        await expect(modal).toBeHidden();
        // The new list opens in Lists of people.
        const lists = page.locator('#person-lists-modal');
        await expect(lists).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(lists).toBeHidden();
        const list = await page.evaluate(() => window.Strom.DataManager.getPersonLists().find(l => l.name.startsWith('Family – Marie'))!);
        // An automatic list of the rule "Family of a person" with the circle (and its axes for an older app).
        expect(list.custom?.auto).toBe(true);
        const cond = (list.custom as unknown as { root: { items: Array<{ c: string; p: Record<string, unknown> }> } }).root.items[0];
        expect(cond.c).toBe('family');
        expect(cond.p).toMatchObject({ personId: 'marie', ring: 2 });

        // The axis with the family (circle 2): its rows.
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(page.locator('#timeline-toolbar')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.showFamilyOnAxis('marie' as never, 2));
        await expect(bars(page)).toHaveCount(9);
        expect(await barIds(page)).toEqual(RING2);

        // The Table in the list: the same people.
        await page.locator('#view-mode-table').click();
        await page.evaluate((id) => window.Strom.UI.setTableScopeTo(id), list.id);
        await expect(tv(page, '.tv-status-count')).toHaveText('9 of 9 people');
        expect(await tableIds(page)).toEqual(RING2);
    });

    test('the person menu: ◎ Select › Family; the person page\'s ⋯ › Family selects it in the view under the page', async ({ page }) => {
        await setup(page);
        await card(page, 'Petr').click();
        const menu = page.locator('.context-menu.person-menu');
        await menu.locator('[data-menu="select"]').click();
        const fam = page.locator('.context-submenu [data-action="select:fam:petr"]');
        await expect(fam).toContainText('Family');
        // Petr's circle 1: his parents, his sister, his son and himself.
        await expect(fam).toContainText('5');
        await fam.click();
        await expect(pill(page).locator('.evidence-pill-label--pick')).toContainText('Petr Lísek');
        await expect(hit(page, 'ludek')).toBeVisible();
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'petr' });

        // From the Table: its scope Selection with the family.
        await page.locator('#view-mode-table').click();
        await expect(page.locator('#table-scope-tree')).toHaveClass(/active/);
        await page.evaluate(() => window.Strom.UI.showPersonPage('marie' as never));
        const w = page.locator('#person-page-modal');
        await expect(w.locator('h1')).toContainText('Marie Lísková');
        await w.locator('.pp-more').click();
        const item = w.locator('[data-pp-menu="family"]');
        await expect(w.locator('.pp-menu [role="menuitem"]:visible').first()).toHaveAttribute('data-pp-menu', 'family');
        await expect(item).toContainText('selects the family in the view the page came from');
        await expect(item.locator('.pp-menu-n')).toHaveText('6');
        await item.click();
        await expect(w).toHaveCount(0);
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'marie' });
        await expect(page.locator('#table-scope-sel')).toHaveClass(/active/);
        await expect(tv(page, '.tv-status-count')).toHaveText('6 of 6 people');
        expect(await tableIds(page)).toEqual(RING1);
    });

    test('a read-only view: the block without Edit…, nothing to save', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.selectPersonFamily('marie' as never, { ring: 1 }, 'picker'));
        await page.evaluate(() => {
            window.Strom.DataManager.isReadOnly = () => true;
            window.Strom.DataManager.listsReadOnly = () => true;
        });
        const pop = await openPicker(page);
        await expect(pop.locator('.sp-selpick-cur .ring')).toBeVisible();
        await expect(pop.locator('.sp-selpick-cur .sp-selpick-edit')).toHaveCount(0);
        await expect(pop.locator('.sp-selpick-save')).toHaveCount(0);
    });

    test('the person of the family deleted: the toast, the axis back to its scope from before (spec 164 §10)', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(page.locator('#timeline-toolbar')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
        await expect(bars(page)).toHaveCount(10);
        await page.evaluate(() => window.Strom.UI.showFamilyOnAxis('marie' as never, 1));
        await expect(bars(page)).toHaveCount(6);
        expect(await page.evaluate(() => window.Strom.UI.viewScope('timeline'))).toBe('sel');

        await page.evaluate(() => window.Strom.DataManager.deletePerson('marie' as never));
        await expect(page.locator('.toast')).toContainText('Selection cleared: Marie Lísková was deleted.');
        expect(await selRef(page)).toBeNull();
        // Whole tree as before, not the default This view.
        await expect.poll(() => page.evaluate(() => window.Strom.UI.viewScope('timeline'))).toBe('tree');
        await expect(page.locator('#timeline-scope-tree')).toHaveClass(/active/);
        await expect(bars(page)).toHaveCount(9);
    });

    test('the Timeline in a window of its own (079): the family is the window\'s; its person deleted, the axis back to its scope', async ({ page, context }) => {
        await setup(page);
        const treeId = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        const sat = await context.newPage();
        await sat.goto(`/strom.html?okno=timeline&tree=${encodeURIComponent(treeId)}&w=fs01aa`);
        await expect(sat.locator('#timeline-toolbar')).toBeVisible();
        expect(await sat.evaluate(() => window.Strom.DataManager.isWindowCopy())).toBe(true);
        await sat.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
        await expect(bars(sat)).toHaveCount(10);
        await sat.evaluate(() => window.Strom.UI.showFamilyOnAxis('marie' as never, 2));
        await expect(bars(sat)).toHaveCount(9);
        await expect(sat.locator('#timeline-toolbar .tl-ring')).toBeVisible();
        // The window's own selection: the main window keeps none.
        expect(await selRef(page)).toBeNull();

        await page.evaluate(() => window.Strom.DataManager.deletePerson('marie' as never));
        await expect(sat.locator('#timeline-toolbar .tl-ring')).toBeHidden();
        await expect.poll(() => sat.evaluate(() => window.Strom.UI.viewScope('timeline'))).toBe('tree');
        await expect(bars(sat)).toHaveCount(9);
        await sat.close();
    });
});

test.describe('the family of a person on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    test('the Scope sheet: Family of a person among the selections to change to; its block with the circle and Clear', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(page.locator('#timeline-toolbar')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
        await expect(bars(page)).toHaveCount(10);
        const btn = page.locator('#timeline-toolbar .timeline-scope-btn');
        await btn.click();
        let sheet = page.locator('.timeline-scope-sheet');
        await expect(sheet).toBeVisible();
        const famRow = sheet.locator('.scope-row[data-sel="fam:marie"]');
        await expect(famRow).toContainText('Family of Marie Lísková');
        await expect(famRow.locator('.scope-row-c')).toHaveText('6');
        // Before the ancestors (spec 164 §9).
        const sels = await sheet.locator('.scope-row[data-sel]').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.sel!));
        expect(sels.indexOf('fam:marie')).toBeLessThan(sels.indexOf('anc:marie'));
        await famRow.click();
        await expect(sheet).toHaveCount(0);
        await expect(bars(page)).toHaveCount(6);
        await expect(btn).toHaveText(/Family: M\. Lísková/);

        await btn.click();
        sheet = page.locator('.timeline-scope-sheet');
        await expect(sheet.locator('[data-scope="sel"]')).toHaveAttribute('aria-checked', 'true');
        await expect(sheet.locator('[data-scope="sel"]')).toContainText('Marie Lísková');
        // The family itself is not offered again.
        await expect(sheet.locator('.scope-row[data-sel="fam:marie"]')).toHaveCount(0);
        const block = sheet.locator('.scope-fam');
        await expect(block).toBeVisible();
        const plus = block.locator('[data-ring-step="1"]');
        expect((await plus.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        await plus.click();
        await expect(block.locator('.ring .depth-stepper-value')).toHaveText('2');
        await expect(bars(page)).toHaveCount(9);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        // Clear the selection: back to the selection and the scope before (O4).
        await expect(block.locator('.sp-selpick-clear')).toHaveText('Clear the selection');
        expect((await block.locator('.sp-selpick-clear').boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        await block.locator('.sp-selpick-clear').click();
        await expect(sheet).toHaveCount(0);
        expect(await selRef(page)).toBeNull();
        await expect(btn).toHaveText(/Scope:\s*Whole tree/);
        await expect(bars(page)).toHaveCount(10);
    });
});
