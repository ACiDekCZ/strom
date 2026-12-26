import { test, expect, type Page } from '@playwright/test';
import { openApp, setHousesView } from './helpers.js';

/**
 * "Save filter as a list…" of the windows Materials and Houses (spec 202 §7): the dialog New list with the filter's rule,
 * the list gives what the window showed and follows the tree; a filter no rule gives exactly is greyed with the part it is
 * for, reached by the keyboard; none without a filter or in a read-only tree; on a phone in Filters and in the ⋯.
 * Every name is invented.
 */

const PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const person = (id: string, firstName: string, lastName: string, town: string, no: string, more: object = {}) => ({
    id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [],
    birthPlace: town, birthAddress: `čp. ${no}`, birthDate: '1820', deathPlace: town, deathAddress: `čp. ${no}`, deathDate: '1880', ...more,
});

/** Three people in two towns; Radovan's portrait and deed, Čeněk's wedding. */
async function open(page: Page, lang = 'en'): Promise<void> {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await openApp(page);
    await page.evaluate(async ({ persons, PX, lang }) => {
        const S = window.Strom;
        const dm = S.DataManager;
        await dm.importAsNewTree({ persons, partnerships: {} } as never, 'Želvíř');
        await S.TreeRenderer.setFocus('a' as never);
        for (const [who, name, kind] of [['a', 'portrait', 'photo'], ['a', 'deed', 'document'], ['c', 'wedding', 'photo']]) {
            const a = dm.addAttachment(who as never, { name: `${name}.png`, mimeType: 'image/png', dataUrl: `${PX}#${name}`, sizeBytes: 70, kind } as never)!;
            dm.setMediaDetails(a.id, { title: name });
        }
        S.UI.dismissUndoToast();
        if (lang !== 'en') (S.UI as unknown as { setLanguage(l: string): void }).setLanguage(lang);
    }, {
        persons: {
            a: person('a', 'Radovan', 'Želvíř', 'Horní Lhotka', '12'), c: person('c', 'Čeněk', 'Krápala', 'Horní Lhotka', '3'),
            e: person('e', 'Vendelín', 'Šlapetný', 'Bělokamen', '7', { deathDate: '1822' }),
        }, PX, lang,
    });
}

const materials = (page: Page) => page.locator('#materials-modal');
const tiles = (page: Page) => materials(page).locator('.mw-canvas .mw-tile');
const save = (page: Page) => page.locator('[data-pop="save-filter"]');
const form = (page: Page) => page.locator('#person-list-new');
const lists = (page: Page) => page.locator('#person-lists-modal');
const housesItem = (page: Page) => page.locator('.houses-menu [data-action="save-filter"]');
const openMaterials = (page: Page, o: object = {}) => page.evaluate(o => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials(o), o);
const openHouses = (page: Page) => page.evaluate(() => window.Strom.UI.showHousesWindow({}));
/** The chip List; where the row has no room for it, the button Filters, which holds it. */
const openListChoice = async (page: Page) => {
    const chip = materials(page).locator('.mw-tools [data-mw="list"]');
    await (await chip.isVisible() ? chip : materials(page).locator('.mw-filters-btn')).click();
};
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const made = (page: Page, kind: 'media' | 'houses') => page.evaluate((kind) => {
    const dm = window.Strom.DataManager;
    return dm.getItemLists(kind).map((l) => {
        const now = dm.liveItemList(l);
        return { name: l.name, auto: l.custom?.auto ?? null, now: (kind === 'media' ? now.media!.map(m => m.name) : now.houses!.map(h => h.house as string)).sort() };
    });
}, kind);

test.describe('a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Materials: nothing without a filter; a person and a kind become an automatic list of the same files', async ({ page }) => {
        await open(page);
        await openMaterials(page);
        await expect(tiles(page)).toHaveCount(3);
        await expect(materials(page).locator('[data-mw="list"]')).toHaveCount(0);
        await page.evaluate(() => (window.Strom.UI as unknown as { closeMaterials?(): void }).closeMaterials?.());
        await openMaterials(page, { person: 'a' });
        await materials(page).locator('[data-mw="kind"]').click();
        await page.locator('.mw-pop .mw-check-row', { hasText: 'Photo' }).click();
        await page.keyboard.press('Escape');
        await expect(tiles(page)).toHaveCount(1);
        await openListChoice(page);
        await save(page).click();
        await expect(form(page).locator('h2')).toHaveText('Save filter as a list');
        await expect(form(page).locator('.pln-sentence')).toHaveText('Conditions from the filter of Materials: Person, Type.');
        await expect(form(page).locator('[data-key="keep"]')).toBeChecked();
        await expect(form(page).locator('.pln-total')).toContainText('1');
        await expect(form(page).locator('#pln-name')).not.toHaveValue('');
        // Escape leaves the window with its filter; a rule nobody touched asks nothing.
        await page.keyboard.press('Escape');
        await expect(form(page)).toHaveCount(0);
        await expect(tiles(page)).toHaveCount(1);
        await openListChoice(page);
        await save(page).click();
        await form(page).locator('#pln-name').fill('Photos of Radovan');
        await form(page).locator('[data-act="create"]').click();
        await expect(lists(page).locator('.pl-item')).toHaveCount(1);
        expect(await made(page, 'media')).toEqual([{ name: 'Photos of Radovan', auto: true, now: ['portrait'] }]);
        await page.keyboard.press('Escape');
        await expect(lists(page)).toHaveCount(0);
        await expect(tiles(page)).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(materials(page)).toBeHidden();
    });

    for (const width of [1440, 1280, 1100, 1024]) {
        test(`Materials: List ▾ for the saving sends no other filter of the row away (de, ${width})`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await open(page, 'de');
            await openMaterials(page);
            const chips = () => materials(page).locator('.mw-tools > .mw-chips > .mw-chip:visible').evaluateAll(els => els.map(e => e.querySelector('[data-mw]')?.getAttribute('data-mw') ?? e.getAttribute('data-mw')));
            const row = materials(page).locator('.mw-tools');
            await expect(tiles(page)).toHaveCount(3);
            const height = await row.evaluate(e => e.clientHeight);
            const before = await chips();
            if (width >= 1280) expect(before).toEqual(['person', 'kind', 'noperson']);
            await materials(page).locator('#materials-search').fill('portrait');
            await expect(tiles(page)).toHaveCount(1);
            expect((await chips()).filter(c => c !== 'list')).toEqual(before);
            expect(await row.evaluate(e => e.clientHeight)).toBe(height);
            await openListChoice(page);
            await expect(save(page)).toBeVisible();
            expect(await wide(page)).toBe(true);
        });
    }

    test('Materials: the search becomes the condition of a text, a word only in the description too', async ({ page }) => {
        await open(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const deed = dm.mediaOf({ personId: 'a' } as never).find(a => a.title === 'deed')!;
            dm.setMediaDetails(deed.id, { note: 'Žňová slavnost' });
        });
        await openMaterials(page, { person: 'a' });
        // Opened at once, before the window searches: the words written are not left out.
        await materials(page).locator('#materials-search').fill('slavnost znova');
        await openListChoice(page);
        await save(page).click();
        await expect(form(page).locator('.pln-sentence')).toHaveText('Conditions from the filter of Materials: Person, Search.');
        await expect(form(page).locator('#pln-name')).toHaveValue('Radovan Želvíř, Search: slavnost znova');
        await expect(form(page).locator('.pln-total')).toContainText('1');
        await form(page).locator('[data-act="create"]').click();
        await expect(lists(page).locator('.pl-item')).toHaveCount(1);
        expect(await made(page, 'media')).toEqual([{ name: 'Radovan Želvíř, Search: slavnost znova', auto: true, now: ['deed'] }]);
    });

    test('Materials: a filter that is no condition is greyed with its reason, the keyboard reaches it and it opens nothing', async ({ page }) => {
        await open(page);
        await openMaterials(page, { person: 'a' });
        await materials(page).locator('[data-mw="notitle"]').click();
        await openListChoice(page);
        await expect(save(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#mw-save-why')).toHaveText('Not possible as a condition: Without title.');
        await save(page).focus();
        await expect(save(page)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(form(page)).toHaveCount(0);
    });

    test('Materials: a read-only tree offers nothing', async ({ page }) => {
        await open(page);
        await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
        await openMaterials(page, { person: 'a' });
        await expect(tiles(page)).toHaveCount(2);
        await expect(materials(page).locator('[data-mw="list"]')).toHaveCount(0);
    });

    test('Houses: with history only becomes an automatic list; the ancestors’ houses and the search are greyed with the reason', async ({ page }) => {
        await open(page);
        await setHousesView(page, 'all');
        await openHouses(page);
        const more = page.locator('#houses-bar-more');
        await expect(more).toBeHidden();
        await page.locator('#houses-only-history').click();
        await more.click();
        await expect(housesItem(page)).toContainText('Save filter as a list…');
        await expect(housesItem(page).locator('.menu-item-note')).toHaveText('With history only');
        await housesItem(page).click();
        await expect(form(page).locator('.pln-sentence')).toHaveText('Conditions from the filter of Houses: With history only.');
        await expect(form(page).locator('#pln-name')).toHaveValue('With history only');
        await page.keyboard.press('Escape');
        await expect(form(page)).toHaveCount(0);
        await expect(more).toBeFocused();
        await more.click();
        await housesItem(page).click();
        await form(page).locator('[data-act="create"]').click();
        await expect(lists(page).locator('.pl-item')).toHaveCount(2);
        expect(await made(page, 'houses')).toEqual([{ name: 'With history only', auto: true, now: ['horni lhotka|12', 'horni lhotka|3'] }]);
        await page.keyboard.press('Escape');
        await expect(lists(page)).toHaveCount(0);

        await page.locator('#houses-modal input[type="search"], #houses-modal .hm-search input').first().fill('lhotka');
        await more.click();
        await expect(housesItem(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(housesItem(page).locator('.menu-item-note')).toHaveText('Not possible as a condition: Search.');
        await expect(housesItem(page)).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(form(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.locator('#houses-modal .hm-search input').first().fill('');
        await page.locator('#houses-view').selectOption({ index: 0 });
        await more.click();
        await expect(housesItem(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(housesItem(page).locator('.menu-item-note')).toContainText('Not possible as a condition: Ancestors’ houses');
    });

    test('Houses: a read-only tree offers nothing', async ({ page }) => {
        await open(page);
        await setHousesView(page, 'all');
        await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
        await openHouses(page);
        await page.locator('#houses-only-history').click();
        await expect(page.locator('#houses-bar-more')).toBeHidden();
    });
});

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    for (const lang of ['en', 'de']) {
        test(`Materials: in the sheet Filters; nothing is wider than the screen (${lang})`, async ({ page }) => {
            await open(page, lang);
            await openMaterials(page, { person: 'a' });
            await materials(page).locator('.mw-filters-btn').click();
            await save(page).scrollIntoViewIfNeeded();
            expect((await save(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
            await page.screenshot({ path: test.info().outputPath(`sheet-${lang}.png`) });
            await save(page).click();
            await expect(form(page).locator('.pln-sentence')).toBeVisible();
            expect(await wide(page)).toBe(true);
            await page.screenshot({ path: test.info().outputPath(`dialog-${lang}.png`) });
            await form(page).locator('[data-act="create"]').click();
            await expect(lists(page).locator('.pl-item')).toHaveCount(2);
            expect((await made(page, 'media'))[0]!.now).toEqual(['deed', 'portrait']);

        });

        test(`Houses: in the ⋯; nothing is wider than the screen (${lang})`, async ({ page }) => {
            await open(page, lang);
            await setHousesView(page, 'all');
            await openHouses(page);
            await page.locator('#houses-only-history').click();
            await page.locator('#houses-bar-more').click();
            await expect(housesItem(page)).toBeVisible();
            expect(await wide(page)).toBe(true);
            await page.screenshot({ path: test.info().outputPath(`houses-${lang}.png`) });
        });
    }
});
