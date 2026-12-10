import { test, expect, Page } from '@playwright/test';
import { openApp, cardAction, seedTree, seedSetting } from './helpers.js';

/**
 * Spec 178 §3 (K2.1, K2.2): Add and another child keeps the dialog open
 * (each child its own undo step), the twin switch takes the previous child's
 * birth date, ⌘/Ctrl+Enter is Add and another. §4 (K3.1, K3.2): Add partner
 * writes the wedding, and asks how an earlier marriage without an end ended —
 * all one undo step. Invented families only (Ostrovid, Velhorn, Marbeck).
 */

async function seed(page: Page, people: Parameters<typeof seedTree>[1], focus: string): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await seedSetting(page, 'language', 'cs');
    await openApp(page);
    await seedTree(page, people, 'Ostrovid', focus);
}

const persons = (page: Page) => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons)
    .map(p => ({ id: p.id, firstName: p.firstName, lastName: p.lastName, birthDate: p.birthDate, birthPlace: p.birthPlace,
        parentIds: p.parentIds, isDeceased: p.isDeceased })));
const unions = (page: Page) => page.evaluate(() => Object.values(window.Strom.DataManager.getData().partnerships)
    .map(u => ({ id: u.id, p1: u.person1Id, p2: u.person2Id, status: u.status, startDate: u.startDate, startPlace: u.startPlace, endDate: u.endDate })));
const undo = (page: Page) => page.evaluate(() => window.Strom.DataManager.undo()?.description ?? null);

test('three children in a row from one dialog: Add and another, ⌘/Ctrl+Enter, each its own undo step', async ({ page }) => {
    await seed(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
    }, 'lumir');
    await cardAction(page, 'Lumír', 'child');
    const rel = page.locator('#relation-modal');
    await expect(rel).toBeVisible();
    const more = rel.locator('#rel-submit-more');
    await expect(more).toHaveText('Přidat a další dítě');
    await expect(more).toHaveAttribute('title', /⌘↵|Ctrl\+Enter/);
    // No previous child of the couple: no twin switch yet.
    await expect(rel.locator('#rel-twin-row')).toBeHidden();

    await rel.locator('#rel-firstname').fill('Zbyhněv');
    await rel.locator('#rel-birthdate').fill('3. 4. 1882');
    await more.click();
    // The dialog stays: the name and the date are emptied, the surname stays, the given name has the focus.
    await expect(rel).toBeVisible();
    await expect(rel.locator('#rel-added-list')).toHaveText('Přidáno: Zbyhněv');
    await expect(rel.locator('#rel-firstname')).toHaveValue('');
    await expect(rel.locator('#rel-firstname')).toBeFocused();
    await expect(rel.locator('#rel-birthdate')).toHaveValue('');
    await expect(rel.locator('#rel-lastname')).toHaveValue('Ostrovid');
    await expect(rel.locator('#rel-other-parent-select')).toHaveValue('radoslava');
    await expect(page.locator('.undo-toast')).toContainText('přidání osoby Zbyhněv Ostrovid (*1882)');
    // Now the twin of Zbyhněv can be added.
    await expect(rel.locator('#rel-twin-row')).toBeVisible();
    await expect(rel.locator('#rel-twin-detail')).toHaveText('(Zbyhněv, * 3. 4. 1882)');

    await page.keyboard.type('Dobroslav');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(rel.locator('#rel-added-list')).toHaveText('Přidáno: Zbyhněv, Dobroslav');
    await expect(rel.locator('#rel-firstname')).toHaveValue('');

    await rel.locator('#rel-firstname').fill('Hostivít');
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();

    const kids = (await persons(page)).filter(p => p.parentIds.includes('lumir') && p.parentIds.includes('radoslava'));
    expect(kids.map(k => k.firstName).sort()).toEqual(['Dobroslav', 'Hostivít', 'Zbyhněv']);
    expect(kids.every(k => k.lastName === 'Ostrovid')).toBe(true);

    // Three undo steps, the last child first.
    expect(await undo(page)).toBe('přidání osoby Hostivít Ostrovid');
    expect(await undo(page)).toBe('přidání osoby Dobroslav Ostrovid');
    expect(await undo(page)).toBe('přidání osoby Zbyhněv Ostrovid (*1882)');
    expect((await persons(page)).filter(p => p.parentIds.includes('lumir'))).toEqual([]);
});

test('twin of the previous child takes its birth date and place; closing after Add and another asks nothing', async ({ page }) => {
    await seed(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
        zbyhnev: { firstName: 'Zbyhněv', lastName: 'Ostrovid', gender: 'male', parents: ['lumir', 'radoslava'],
            birthDate: '1882-04-03', birthPlace: 'Hostivínov nad Ostrovem' },
    }, 'lumir');
    await cardAction(page, 'Lumír', 'child');
    const rel = page.locator('#relation-modal');
    // The couple already has a child with a birth date: the switch is there from the start.
    await expect(rel.locator('#rel-twin-row')).toBeVisible();
    await expect(rel.locator('#rel-twin-detail')).toHaveText('(Zbyhněv, * 3. 4. 1882)');
    const placeBefore = await rel.locator('#rel-birthplace').inputValue();

    await rel.locator('#rel-twin').check();
    await expect(rel.locator('#rel-birthdate')).toHaveValue('3.4.1882');
    await expect(rel.locator('#rel-birthdate-from')).toHaveText(/jako Zbyhněv \(dvojče\)/);
    await expect(rel.locator('#rel-birthplace')).toHaveValue('Hostivínov nad Ostrovem');
    // Off: back to what was there.
    await rel.locator('#rel-twin').uncheck();
    await expect(rel.locator('#rel-birthdate')).toHaveValue('');
    await expect(rel.locator('#rel-birthplace')).toHaveValue(placeBefore);
    await rel.locator('#rel-twin').check();

    await rel.locator('#rel-firstname').fill('Dobroslav');
    await rel.locator('#rel-submit-more').click();
    await expect(rel.locator('#rel-added-list')).toHaveText('Přidáno: Dobroslav');
    // The twin switch is off again for the next one.
    await expect(rel.locator('#rel-twin')).not.toBeChecked();
    await expect(rel.locator('#rel-twin-detail')).toHaveText('(Dobroslav, * 3. 4. 1882)');
    const dobroslav = (await persons(page)).find(p => p.firstName === 'Dobroslav');
    expect(dobroslav).toMatchObject({ birthDate: '1882-04-03', birthPlace: 'Hostivínov nad Ostrovem' });

    // Nothing typed since the last save: Escape closes without the Unsaved changes question.
    await page.keyboard.press('Escape');
    await expect(rel).toBeHidden();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
});

test('Add partner: the wedding is written and the earlier marriage ended by death stays a widowhood — one undo step', async ({ page }) => {
    await seed(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'], deathDate: '1884' },
    }, 'lumir');
    await cardAction(page, 'Lumír', 'partner');
    const rel = page.locator('#relation-modal');
    await expect(rel.locator('#rel-marriage-group')).toBeVisible();
    await expect(rel.locator('#rel-submit-more')).toBeHidden();
    const prev = rel.locator('.rel-prev-union');
    await expect(prev).toHaveCount(1);
    await expect(prev.locator('.rel-prev-union-q')).toHaveText('Předchozí manželství: Radoslava Velhornová † 1884 – jak skončilo?');
    await expect(prev.locator('[data-end="death"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(prev.locator('.rel-end-note')).toHaveText('předvybráno podle data úmrtí');

    await rel.locator('#rel-firstname').fill('Vojmíra');
    await rel.locator('#rel-lastname').fill('Marbecková');
    await rel.locator('#rel-marriage-date').fill('12. 9. 1886');
    await rel.locator('#rel-marriage-place').fill('Norhamn');
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();

    const all = await unions(page);
    const newId = (await persons(page)).find(p => p.firstName === 'Vojmíra')!.id;
    expect(all.find(u => u.p1 === newId || u.p2 === newId)).toMatchObject({ status: 'married', startDate: '1886-09-12', startPlace: 'Norhamn' });
    // The partner's death ends the first marriage: no end date (that would read as a divorce), still a marriage.
    expect(all.find(u => u.p1 === 'radoslava' || u.p2 === 'radoslava')).toMatchObject({ status: 'married', endDate: undefined });

    expect(await undo(page)).toBe('přidání partnera Vojmíra Marbecková');
    expect((await persons(page)).some(p => p.firstName === 'Vojmíra')).toBe(false);
    expect(await unions(page)).toHaveLength(1);
});

test('Add partner with three open marriages: two questions and a sentence; Divorce and Death written in the same step', async ({ page }) => {
    await seed(page, {
        lumir: { firstName: 'Lumír', lastName: 'Ostrovid', gender: 'male', partners: ['radoslava', 'zbyhneva', 'bojmira'] },
        radoslava: { firstName: 'Radoslava', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
        zbyhneva: { firstName: 'Zbyhněva', lastName: 'Marbecková', gender: 'female', partners: ['lumir'] },
        bojmira: { firstName: 'Bojmíra', lastName: 'Velhornová', gender: 'female', partners: ['lumir'] },
    }, 'lumir');
    await cardAction(page, 'Lumír', 'partner');
    const rel = page.locator('#relation-modal');
    const prev = rel.locator('.rel-prev-union');
    await expect(prev).toHaveCount(2);
    await expect(rel.locator('.rel-prev-more')).toHaveText('a další manželství bez konce ve Spravovat vztahy');
    // Alive, no date of death: nothing chosen.
    await expect(prev.first().locator('[aria-pressed="true"]')).toHaveCount(0);
    await expect(prev.first().locator('.rel-end-note')).toHaveText('nepovinné – bez volby se nic nezmění');
    await prev.nth(0).locator('[data-end="divorce"]').click();
    await prev.nth(1).locator('[data-end="death"]').click();
    await expect(prev.nth(1).locator('[data-end="death"]')).toHaveAttribute('aria-pressed', 'true');

    await rel.locator('#rel-firstname').fill('Vojmíra');
    await rel.locator('#rel-submit-btn').click();
    await expect(rel).toBeHidden();

    const status = async () => Object.fromEntries((await unions(page)).map(u => [u.p1 === 'lumir' ? u.p2 : u.p1, u.status]));
    expect(await status()).toMatchObject({ radoslava: 'divorced', zbyhneva: 'married', bojmira: 'married' });
    expect((await persons(page)).find(p => p.id === 'zbyhneva')?.isDeceased).toBe(true);

    expect(await undo(page)).toBe('přidání partnera Vojmíra');
    expect(await status()).toEqual({ radoslava: 'married', zbyhneva: 'married', bojmira: 'married' });
    expect((await persons(page)).find(p => p.id === 'zbyhneva')?.isDeceased).toBeFalsy();
});
