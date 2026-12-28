import { test, expect, type Locator, type Page } from '@playwright/test';
import { openApp, cardAction, personModal, pickGender } from './helpers.js';

/**
 * "+ source" with advanced fields off (B099): a birth, a death, an event and a
 * marriage without a source offer a quiet link looking as "+ house"; in the
 * window of a new person (and of a new relative) it saves first, as "Save and
 * continue" does, then opens the picker. A cited fact and the fields that stay
 * behind the setting are as before; a locked person has no link.
 * Invented family.
 */
const picker = (page: Page) => page.locator('#source-picker-modal');
const relation = (page: Page) => page.locator('#relation-modal');
const birthLink = (page: Page) => page.locator('#birth-sources-group .fact-cite-btn');
const deathLink = (page: Page) => page.locator('#death-sources-group .fact-cite-btn');

async function start(page: Page, advanced = false, name = 'Lumír'): Promise<void> {
    await openApp(page);
    await page.evaluate(async ({ advanced, name }) => {
        window.Strom.SettingsManager.setAdvancedFields(advanced);
        const p = (id: string, firstName: string, gender: string, extra = {}) =>
            ({ id, firstName, lastName: 'Ostrovid', gender, isPlaceholder: false, partnerships: ['u1'], parentIds: [], childIds: [], ...extra });
        await window.Strom.DataManager.importAsNewTree({
            persons: {
                l: p('l', name, 'male', { birthDate: '1870', deathDate: '1931', events: [{ id: 'e1', type: 'baptism', date: '1870' }] }),
                b: p('b', 'Bohdana', 'female', { birthDate: '1875' }),
            },
            partnerships: { u1: { id: 'u1', person1Id: 'l', person2Id: 'b', childIds: [], status: 'married', startDate: '1895' } },
            sources: { s1: { id: 's1', title: 'Matrika Kolomazov 1840–1870' } },
        } as never, 'Ostrovid');
    }, { advanced, name });
}

const person = (page: Page, first: string) => page.evaluate(f =>
    Object.values(window.Strom.DataManager.getData().persons).find(p => p.firstName === f) as unknown as Record<string, unknown> | undefined, first);
const count = (page: Page) => page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).length);
async function pick(page: Page): Promise<void> {
    await expect(picker(page)).toBeVisible();
    await picker(page).locator('.source-picker-item', { hasText: 'Matrika' }).click();
}
const look = (l: Locator) => l.evaluate(e => {
    const c = getComputedStyle(e);
    return [c.color, c.fontSize, c.fontFamily, c.fontWeight, c.textDecorationLine, c.textDecorationStyle, c.textUnderlineOffset, c.backgroundColor, c.borderTopWidth, c.padding, c.boxShadow];
});
const overflowX = (l: Locator) => l.evaluate(root => [root, ...root.querySelectorAll<HTMLElement>('*')]
    .filter(e => e.scrollWidth > e.clientWidth + 1 && ['auto', 'scroll'].includes(getComputedStyle(e).overflowX)).map(e => e.id || e.className));

test('a birth and a death without a source: the link looks as "+ house" and cites; cited, the row as with advanced fields', { tag: '@smoke' }, async ({ page }) => {
    await start(page);
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('l' as never));
    await expect(birthLink(page)).toHaveText('+ source');
    await expect(deathLink(page)).toHaveText('+ source');
    await expect(page.locator('#birth-sources-group > label')).toBeHidden();
    const house = await look(page.locator('#birth-details .detail-more'));
    expect(await look(birthLink(page))).toEqual(house);
    expect(await look(deathLink(page))).toEqual(house);
    await birthLink(page).click();
    await pick(page);
    expect((await person(page, 'Lumír'))?.birthSourceIds).toEqual(['s1']);
    await expect(page.locator('#birth-sources-group .source-chip')).toHaveCount(1);
    await expect(page.locator('#birth-sources-group > label')).toBeVisible();
    await expect(birthLink(page)).not.toHaveClass(/source-quick/);
    await deathLink(page).click();
    await pick(page);
    expect((await person(page, 'Lumír'))?.deathSourceIds).toEqual(['s1']);
    // What stays behind the setting.
    for (const id of ['refn-group', 'question-group', 'person-sources-section', 'attachments-section']) {
        await expect(page.locator(`#${id}`), id).toBeHidden();
    }
});

test('a living person: no link at the death until it is filled in', async ({ page }) => {
    await start(page);
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('b' as never));
    // Born 1875: presumed dead until said otherwise.
    await page.locator('#input-is-deceased').uncheck();
    await expect(birthLink(page)).toBeVisible();
    await expect(deathLink(page)).toBeHidden();
    await page.locator('#input-deathdate').fill('1940');
    await expect(deathLink(page)).toBeVisible();
});

test('a saved event: the link cites it, then the section is whole', async ({ page }) => {
    await start(page);
    await page.evaluate(() => { window.Strom.UI.showEditPersonModal('l' as never); window.Strom.UI.showEditEventModal('e1' as never); });
    const cite = page.locator('#btn-cite-event');
    await expect(cite).toHaveText('+ source');
    await expect(page.locator('#event-sources-section > label')).toBeHidden();
    await cite.click();
    await pick(page);
    await expect(page.locator('#event-sources-chips .source-chip')).toHaveCount(1);
    await expect(page.locator('#event-sources-section > label')).toBeVisible();
    await expect(cite).toHaveText('Cite a source');
    expect(((await person(page, 'Lumír'))?.events as { sourceIds: string[] }[])[0].sourceIds).toEqual(['s1']);
});

test('a marriage: the link among its links cites it, then its chips as before', async ({ page }) => {
    await start(page);
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('l' as never));
    const link = page.locator('.pg-add-source');
    await expect(link).toHaveText('+ source');
    expect(await look(link)).toEqual(await look(page.locator('.pg-links .detail-more')));
    await link.click();
    await pick(page);
    await expect(page.locator('.partnership-citations .source-chip')).toHaveCount(1);
    await expect(page.locator('.partnership-cite-btn')).toBeVisible();
    await expect(link).toHaveCount(0);
});

test('advanced fields on: a saved person as before, no quiet links', async ({ page }) => {
    await start(page, true);
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('l' as never));
    await expect(page.locator('#birth-sources-group > label')).toBeVisible();
    await expect(birthLink(page)).not.toHaveClass(/source-quick/);
    await page.evaluate(() => window.Strom.UI.showEditEventModal('e1' as never));
    await expect(page.locator('#btn-cite-event')).toHaveText('Cite a source');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('l' as never));
    await expect(page.locator('.partnership-cite-btn')).toBeVisible();
    await expect(page.locator('.pg-add-source')).toHaveCount(0);
});

test('a locked person: no link anywhere', async ({ page }) => {
    await start(page);
    await page.evaluate(() => { window.Strom.DataManager.getData().persons['l' as never].isLocked = true; });
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('l' as never));
    await expect(personModal(page)).toBeVisible();
    await expect(birthLink(page)).toBeHidden();
    await expect(deathLink(page)).toBeHidden();
    await page.evaluate(() => window.Strom.UI.showEditEventModal('e1' as never));
    await expect(page.locator('#btn-cite-event')).toBeHidden();
    await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('l' as never));
    await expect(page.locator('.pg-add-source')).toHaveCount(0);
});

for (const advanced of [false, true]) {
    test(`a new person (advanced fields ${advanced ? 'on' : 'off'}): saved as with Save and continue, then the picker`, async ({ page }) => {
        await start(page, advanced);
        await page.evaluate(() => window.Strom.UI.showAddPersonModal());
        await expect(birthLink(page)).toHaveText('+ source');
        await page.locator('#input-firstname').fill('Bořivoj');
        await page.locator('#input-birthdate').fill('1901');
        await birthLink(page).click();
        await expect(picker(page)).toBeVisible();
        expect(await count(page)).toBe(3);
        await expect(page.locator('#pm-saved-note')).toBeVisible();
        await pick(page);
        expect(await person(page, 'Bořivoj')).toMatchObject({ birthDate: '1901', birthSourceIds: ['s1'] });
        await expect(page.locator('#birth-sources-group .source-chip')).toHaveCount(1);
        await expect(personModal(page)).toBeVisible();
    });
}

test('a new person: the death\'s link once a death is filled in cites the death', async ({ page }) => {
    await start(page);
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await page.locator('#input-firstname').fill('Bořivoj');
    await page.locator('#expand-details').click();
    await expect(deathLink(page)).toBeHidden();
    await page.locator('#input-deathdate').fill('1950');
    await deathLink(page).click();
    await pick(page);
    expect((await person(page, 'Bořivoj'))?.deathSourceIds).toEqual(['s1']);
});

test('a new person that cannot be saved: refused as with Save and continue, no picker', async ({ page }) => {
    await start(page);
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await page.locator('#input-birthdate').fill('1901');
    await birthLink(page).click();
    await expect(page.locator('#pm-saved-note')).toBeHidden();
    await expect(picker(page)).toBeHidden();
    expect(await count(page)).toBe(2);
});

for (const kind of ['parent', 'partner', 'child', 'sibling'] as const) {
    test(`a new relative (${kind}): added as with Add and continue, then the picker`, async ({ page }) => {
        await start(page);
        await cardAction(page, 'Lumír', kind);
        const link = relation(page).locator('#rel-birth-source');
        await expect(link).toHaveText('+ source');
        await relation(page).locator('#rel-firstname').fill('Bořivoj');
        await relation(page).locator('#rel-lastname').fill('Ostrovid');
        await pickGender(relation(page), 'male');
        await link.click();
        await expect(relation(page)).toBeHidden();
        await pick(page);
        expect((await person(page, 'Bořivoj'))?.birthSourceIds).toEqual(['s1']);
        await expect(personModal(page)).toBeVisible();
        await expect(page.locator('#birth-sources-group .source-chip')).toHaveCount(1);
    });
}

test('a new relative: the death\'s link, a refused one, an existing person', async ({ page }) => {
    await start(page);
    await cardAction(page, 'Lumír', 'child');
    // No name: refused as with Add and continue.
    await relation(page).locator('#rel-birthdate').fill('nonsense');
    await relation(page).locator('#rel-birth-source').click();
    await expect(relation(page)).toBeVisible();
    await expect(picker(page)).toBeHidden();
    expect(await count(page)).toBe(2);
    await relation(page).locator('#rel-birthdate').fill('1899');
    await relation(page).locator('#rel-firstname').fill('Bořivoj');
    await pickGender(relation(page), 'male');
    await relation(page).locator('#rel-expand-btn').click();
    await expect(relation(page).locator('#rel-death-source')).toBeHidden();
    await relation(page).locator('#rel-deathdate').fill('1950');
    await relation(page).locator('#rel-death-source').click();
    await pick(page);
    expect((await person(page, 'Bořivoj'))?.deathSourceIds).toEqual(['s1']);
});

for (const { width, dark } of [{ width: 390, dark: true }, { width: 390, dark: false }, { width: 1024, dark: false }, { width: 1440, dark: true }, { width: 1440, dark: false }]) {
    test(`German at ${width}${dark ? ', dark' : ''}: a long name, nothing overflows`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
        await start(page, false, 'Maximilian Kunhut Severin Lumír');
        const shot = (what: string) => page.screenshot({ path: info.outputPath(`b099-${what}-${width}${dark ? '-dark' : ''}.png`) });
        await page.evaluate(() => { window.Strom.UI.setLanguage('de'); window.Strom.UI.showEditPersonModal('l' as never); });
        await expect(birthLink(page)).toHaveText('+ Quelle');
        await birthLink(page).scrollIntoViewIfNeeded();
        if (width === 390) expect((await birthLink(page).boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        expect(await overflowX(personModal(page))).toEqual([]);
        await shot('person');
        await page.evaluate(() => window.Strom.UI.showEditEventModal('e1' as never));
        await expect(page.locator('#btn-cite-event')).toHaveText('+ Quelle');
        await shot('event');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.showRelationshipsPanel('l' as never));
        await page.locator('.pg-add-source').scrollIntoViewIfNeeded();
        if (width === 390) expect((await page.locator('.pg-add-source').boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
        expect(await overflowX(page.locator('#relationships-modal'))).toEqual([]);
        await shot('marriage');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.addRelation('l' as never, 'child'));
        await expect(relation(page).locator('#rel-birth-source')).toBeVisible();
        expect(await overflowX(relation(page))).toEqual([]);
        await shot('relative');
    });
}
