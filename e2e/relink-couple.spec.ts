import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, seedSetting } from './helpers.js';

/**
 * Spec 178 §15 (K9): Reassign… lists the other parent's partners first (with
 * the marriage), then people of a fitting age, the others, born after the
 * child last and dimmed; "Move to another couple…" in the Parents heading
 * moves the child to both people of a couple in one undo step, the result
 * said in the Relationships dialog. Invented families only (Ostrovid,
 * Velhorn, Marbeck).
 */

const PEOPLE = {
    bohumir: { firstName: 'Bohumír', lastName: 'Ostrovid', gender: 'male' as const, birthDate: '1825', partners: ['kvetoslava'] },
    kvetoslava: { firstName: 'Květoslava', lastName: 'Ostrovidová', gender: 'female' as const, birthDate: '1830', partners: ['bohumir'] },
    dobromil: { firstName: 'Dobromil', lastName: 'Ostrovid', gender: 'male' as const, birthDate: '1851', parents: ['bohumir', 'kvetoslava'],
        partners: ['radomira', 'zelmira'] },
    radomira: { firstName: 'Radomíra', lastName: 'Velhornová', gender: 'female' as const, birthDate: '1856', partners: ['dobromil'] },
    zelmira: { firstName: 'Želmíra', lastName: 'Marbecková', gender: 'female' as const, birthDate: '1862', partners: ['dobromil'] },
    vitek: { firstName: 'Vítek', lastName: 'Ostrovid', gender: 'male' as const, birthDate: '1880', parents: ['dobromil', 'radomira'] },
    hostivit: { firstName: 'Hostivít', lastName: 'Marbeck', gender: 'male' as const, birthDate: '1870', partners: ['bojana'] },
    bojana: { firstName: 'Bojana', lastName: 'Velhornová', gender: 'female' as const, birthDate: '1874', partners: ['hostivit'] },
    jarmila: { firstName: 'Jarmila', lastName: 'Velhornová', gender: 'female' as const, birthDate: '1890' },
};

async function seed(page: Page, lang: 'cs' | 'en'): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', lang);
    await openApp(page);
    await seedTree(page, PEOPLE, 'Ostrovid', 'vitek');
    // The weddings' years.
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        const years: Record<string, string> = {
            u_bohumir_kvetoslava: '1850', u_dobromil_radomira: '1878', u_dobromil_zelmira: '1886', u_bojana_hostivit: '1906',
        };
        for (const [id, startDate] of Object.entries(years)) DM.updatePartnership(id as never, { startDate });
    });
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('vitek' as never, false));
    await expect(page.locator('#relationships-modal')).toBeVisible();
}

const parentsOf = (page: Page, id: string) => page.evaluate((id) => {
    const data = window.Strom.DataManager.getData();
    const p = data.persons[id];
    const unions = Object.values(data.partnerships).filter(u => u.childIds.includes(id)).map(u => u.id);
    return { parents: [...p.parentIds].sort(), unions };
}, id);

test('Move to another couple: nearby couples first, the search, Move, the result in the dialog, one undo step', async ({ page }) => {
    await seed(page, 'cs');
    const panel = page.locator('#relationships-modal');
    const link = panel.locator('.rel-move-pair-btn');
    await expect(link).toHaveText('Přesunout k jinému páru…');
    await link.click();

    const dlg = page.locator('#move-pair-modal');
    await expect(dlg).toBeVisible();
    await expect(dlg.locator('h2')).toHaveText('Přesunout k jinému páru');
    await expect(dlg.locator('.move-pair-now')).toHaveText('Vítek Ostrovid (*1880) – teď u páru Dobromil Ostrovid + Radomíra Velhornová.');
    await expect(dlg.locator('.source-picker-section')).toHaveText(['Z okolí', 'Ostatní páry']);
    const rows = dlg.locator('.move-pair-row');
    await expect(rows.locator('.move-pair-names')).toHaveText([
        'Dobromil Ostrovid + Želmíra Marbecková',
        'Bohumír Ostrovid + Květoslava Ostrovidová',
        'Hostivít Marbeck + Bojana Velhornová',
    ]);
    await expect(rows.locator('.move-pair-meta')).toHaveText(['∞ 1886 · 0 dětí', '∞ 1850 · 1 dítě', '∞ 1906 · 0 dětí']);
    const go = dlg.locator('#move-pair-go');
    await expect(go).toBeDisabled();

    // The search narrows the couples (accents aside).
    await dlg.locator('.move-pair-q').fill('zelmira');
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(rows.first()).toHaveAttribute('aria-selected', 'true');
    await expect(go).toBeEnabled();
    await go.click();
    await expect(dlg).toBeHidden();

    // Said in the dialog, under the moved parents; no toast under it.
    const note = panel.locator('#relationships-note');
    await expect(note).toBeVisible();
    await expect(note).toHaveText('Vítek Ostrovid: přesun od páru Dobromil Ostrovid + Radomíra Velhornová k páru Dobromil Ostrovid + Želmíra Marbecková.');
    await expect(page.locator('.undo-toast', { hasText: 'přesun' })).toHaveCount(0);
    await expect(panel.locator('.rel-section').first().locator('.rel-item-name')).toHaveText(['Dobromil Ostrovid', 'Želmíra Marbecková']);
    expect(await parentsOf(page, 'vitek')).toEqual({ parents: ['dobromil', 'zelmira'], unions: ['u_dobromil_zelmira'] });

    // Save: one undo step that says the move, and Undo puts the child back.
    await panel.locator('.buttons .primary').click();
    await expect(panel).toBeHidden();
    await expect(page.locator('.undo-toast', { hasText: 'přesun Vítek' })).toContainText('přesun Vítek Ostrovid (*1880) od Dobromil Ostrovid (*1851) + Radomíra Velhornová (*1856) k Dobromil Ostrovid (*1851) + Želmíra Marbecková (*1862)');
    expect(await page.evaluate(() => window.Strom.DataManager.undo()?.description)).toMatch(/^přesun Vítek Ostrovid/);
    expect(await parentsOf(page, 'vitek')).toEqual({ parents: ['dobromil', 'radomira'], unions: ['u_dobromil_radomira'] });
});

test('Reassign: the other parent\'s partners, a fitting age, the others, born after the child last; the result in the dialog', async ({ page }) => {
    await seed(page, 'en');
    const panel = page.locator('#relationships-modal');
    // Radomíra's row (the mother) → Reassign…
    await panel.locator('.rel-reassign-btn[data-rel-id="radomira"]').click();
    const dlg = page.locator('#reassign-modal');
    await expect(dlg).toBeVisible();
    await dlg.locator('.person-picker-input').click();
    const list = dlg.locator('.person-picker-dropdown');
    await expect(list.locator('.person-picker-section')).toHaveText(['Partners of the other parent', 'Fitting age', 'Others']);
    const items = list.locator('.person-picker-item');
    await expect(items.first()).toContainText('Želmíra Marbecková');
    await expect(items.first().locator('.person-picker-gnote')).toHaveText('∞ Dobromil Ostrovid 1886');
    // Born 15–50 years before 1880: Květoslava (1830), Bojana (1874 is too young); Bohumír (1825) is older than 50 years.
    await expect(items.nth(1)).toContainText('Květoslava Ostrovidová');
    // Born after the child: last, dimmed, with a note.
    const last = items.last();
    await expect(last).toContainText('Jarmila Velhornová');
    await expect(last).toHaveClass(/is-muted/);
    await expect(last.locator('.person-picker-gnote')).toHaveText('born after the child');

    await items.first().click();
    await expect(dlg).toBeHidden();
    await expect(panel.locator('#relationships-note')).toHaveText('Vítek Ostrovid now links to Želmíra Marbecková');
    await expect(page.locator('.undo-toast', { hasText: 'now links' })).toHaveCount(0);
    expect(await parentsOf(page, 'vitek')).toEqual({ parents: ['dobromil', 'zelmira'], unions: ['u_dobromil_zelmira'] });
});
