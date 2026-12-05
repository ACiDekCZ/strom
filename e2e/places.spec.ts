import { test, expect, type Page } from '@playwright/test';
import { openApp, createFirstPerson, card, cardAction, personModal } from './helpers.js';

/**
 * Places registry (K5): suggestions come from the tree's own places (nothing is
 * downloaded), and a place written several ways is flagged and can be unified
 * in one click.
 */
test('place suggestions come from the tree, most used first', async ({ page }) => {
    // Built from scratch rather than from the demo, which carries places of its
    // own — this is about the suggestions coming from THIS tree's places.
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = dm.getAllPersons()[0];
        dm.updatePerson(jan.id, { birthPlace: 'Kolín', deathPlace: 'Kolín' });
        const marie = dm.createPerson({ firstName: 'Marie', lastName: 'Novakova', gender: 'female' });
        dm.updatePerson(marie.id, { birthPlace: 'Beroun' });
        window.Strom.TreeRenderer.render();
    });
    // Most used first: Kolín (2×) before Beroun (1×).
    await expect.poll(() => page.evaluate(() =>
        [...document.querySelectorAll('#places-datalist option')].map(o => (o as HTMLOptionElement).value)
    )).toEqual(['Kolín', 'Beroun']);

    // The birth-place field offers them.
    await cardAction(page, 'Jan', 'edit');
    await expect(personModal(page).locator('#input-birthplace')).toHaveAttribute('list', 'places-datalist');
});

test('a place written two ways is flagged and unified by the Fix button', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = dm.getAllPersons()[0];
        dm.updatePerson(jan.id, { birthPlace: 'Děčín', deathPlace: 'decin' });
    });

    const treeId = await page.evaluate(() => window.Strom.TreeManager.getActiveTreeId());
    await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id, section: 'errors' }), treeId);
    const modal = page.locator('#tree-health-modal');
    await expect(modal).toBeVisible();
    // A lead (Leads, its group closed until opened) named after the type.
    const group = modal.locator('.vq-group[data-type="placeSpelling"]');
    await expect(group.locator('.vq-group-name')).toContainText('written several ways');
    await group.locator('.vq-group-head').click();
    const issue = group.locator('.validation-issue');
    await expect(issue).toBeVisible();

    // One click unifies every spelling to the most-used one.
    await issue.locator('.validation-fix-btn').click();
    await expect(modal.locator('.vq-group[data-type="placeSpelling"]')).toHaveCount(0);
    const places = await page.evaluate(() => {
        const p = window.Strom.DataManager.getAllPersons()[0];
        return [p.birthPlace, p.deathPlace];
    });
    expect(places[0]).toBe(places[1]);   // same spelling now
});

test('the places manager cleans up orphaned coordinates (undoable)', async ({ page }) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const jan = dm.getAllPersons()[0];
        dm.updatePerson(jan.id, { birthPlace: 'Kolín' });
        // One live pin (Kolín, Jan's birthplace) + one orphan pin (Praha —
        // nobody in the tree writes Praha any more).
        dm.setPlaceGeos(new Map([
            ['kolin', { lat: 50.0, lon: 15.2, label: 'Kolín' }],
            ['praha', { lat: 50.08, lon: 14.42, label: 'Praha' }],
        ]));
        window.Strom.TreeRenderer.render();
    });

    await page.evaluate(() => window.Strom.UI.showPlacesManager());
    const modal = page.locator('#places-modal');
    await expect(modal).toBeVisible();

    // The footer offers the cleanup with the orphan count.
    const cleanBtn = page.locator('#places-clean-orphans');
    await expect(cleanBtn).toBeEnabled();
    await expect(cleanBtn).toContainText('(1)');

    // B43: the sweep (its undo step copies and saves the whole tree) runs under the button's working state,
    // painted before it: the state as the sweep starts is kept.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager as unknown as { clearOrphanPlaces(): number; __seen?: string | null };
        const real = dm.clearOrphanPlaces.bind(dm);
        dm.clearOrphanPlaces = () => {
            const b = document.getElementById('places-clean-orphans');
            dm.__seen = `${b?.dataset.busy ?? ''}|${b?.getAttribute('aria-disabled') ?? ''}`;
            return real();
        };
    });
    await cleanBtn.click();
    await page.locator('#confirmation-modal #confirm-ok-btn').click();
    await expect.poll(() => page.evaluate(() => (window.Strom.DataManager as unknown as { __seen?: string }).__seen)).toBe('lock|true');
    await expect(page.locator('.toast', { hasText: 'Removed 1 orphaned place.' })).toBeVisible();

    // Only the orphan is gone; the live pin stays.
    await expect.poll(() => page.evaluate(() =>
        Object.keys(window.Strom.DataManager.getData().places || {}).sort()
    )).toEqual(['kolin']);

    // Undo restores the orphan (it went through the normal mutation path).
    await page.evaluate(() => window.Strom.DataManager.undo());
    await expect.poll(() => page.evaluate(() =>
        Object.keys(window.Strom.DataManager.getData().places || {}).sort()
    )).toEqual(['kolin', 'praha']);
});

/**
 * The Places dialog (1028): alphabetical as the UI language sorts, a search over
 * the list (no diacritics needed), a "Not looked up" chip so places without
 * coordinates do not get lost, and opening on a place still works with a filter.
 */
test.describe('the Places dialog: order, search and the "Not looked up" chip', () => {
    async function setup(page: Page): Promise<void> {
        await openApp(page);
        await createFirstPerson(page, 'Jan', 'Lhoták');
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const jan = dm.getAllPersons()[0];
            dm.updatePerson(jan.id, { birthPlace: 'Chmelník', deathPlace: 'Hlinsko' });
            for (const [firstName, birthPlace] of [['Marie', 'Čapkov'], ['Petra', 'Cetkovice'], ['Anna', 'Ivančice'], ['Hana', 'Chvojkov']]) {
                const p = dm.createPerson({ firstName, lastName: 'Lhotáková', gender: 'female' });
                dm.updatePerson(p.id, { birthPlace });
            }
            dm.setPlaceGeos(new Map([
                ['hlinsko', { lat: 49.76, lon: 15.9, label: 'Hlinsko' }],
                ['cetkovice', { lat: 50.07, lon: 15.07, label: 'Cetkovice' }],
            ]));
            window.Strom.UI.setLanguage('cs' as never);
            window.Strom.TreeRenderer.render();
        });
    }
    const modal = (page: Page) => page.locator('#places-modal');
    const shownKeys = (page: Page) => page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('#places-modal .place-row')].filter(r => !r.hidden).map(r => r.dataset.key));
    const open = (page: Page, focusKey?: string) =>
        page.evaluate((k) => window.Strom.UI.showPlacesManager(k, undefined, 'tree'), focusKey);
    const noneChip = (page: Page) => modal(page).locator('.places-chip[data-filter="none"]');

    test('by state first; by name alphabetical in Czech ("Ch" after "H")', async ({ page }) => {
        await setup(page);
        await open(page);
        await expect(modal(page)).toBeVisible();
        // By state: the places without a location before the placed ones, each part by name.
        expect(await shownKeys(page)).toEqual(['capkov', 'chmelnik', 'chvojkov', 'ivancice', 'cetkovice', 'hlinsko']);
        await modal(page).locator('#places-sort').selectOption('name');
        await expect.poll(() => shownKeys(page)).toEqual(['cetkovice', 'capkov', 'hlinsko', 'chmelnik', 'chvojkov', 'ivancice']);
        // Without coordinates still marked, by the state's badge.
        await expect(modal(page).locator('.place-row-unplaced')).toHaveCount(4);
        await expect(modal(page).locator('.place-row[data-key="capkov"] .place-state[data-state="none"]')).toHaveText('○ Zatím nehledáno');
        // A location without its source (set before sources were kept): said so, not "Map" (D3).
        await expect(modal(page).locator('.place-row[data-key="hlinsko"] .place-origin[data-origin="unknown"]')).toHaveText('Zdroj polohy neuveden');
    });

    test('the search finds a place without diacritics, counts and says when nothing matches', async ({ page }) => {
        await setup(page);
        await open(page);
        const search = modal(page).locator('#places-filter');
        await expect(search).toHaveAttribute('placeholder', 'Hledat místo');
        await search.fill('capkov');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov']);
        await expect(modal(page).locator('#places-filter-count')).toHaveText('1 ze 6');
        await expect(modal(page).locator('#places-filter-none')).toBeHidden();

        await search.fill('lhota u nikde');
        await expect.poll(() => shownKeys(page)).toEqual([]);
        await expect(modal(page).locator('#places-filter-none')).toHaveText('Žádné místo neodpovídá.');
        await expect(modal(page).locator('#places-filter-none')).toBeVisible();

        // × empties it: the whole list again.
        await modal(page).locator('#places-filter-clear').click();
        await expect.poll(() => shownKeys(page)).toHaveLength(6);
        await expect(modal(page).locator('#places-filter-count')).toHaveText('');

        // Escape empties the search first and the dialog stays; the next one closes it.
        await search.fill('ch');
        await expect.poll(() => shownKeys(page)).toEqual(['chmelnik', 'chvojkov']);
        await search.press('Escape');
        await expect(search).toHaveValue('');
        await expect(modal(page)).toBeVisible();
        await expect.poll(() => shownKeys(page)).toHaveLength(6);
        await search.press('Escape');
        await expect(modal(page)).toHaveCount(0);
    });

    test('the "Not looked up" chip shows only the places without coordinates, with their count', async ({ page }) => {
        await setup(page);
        await open(page);
        const chip = noneChip(page);
        await expect(chip).toContainText('Nehledáno');
        await expect(chip.locator('.places-chip-n')).toHaveText('4');
        await expect(chip).toHaveAttribute('aria-pressed', 'false');
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov', 'chmelnik', 'chvojkov', 'ivancice']);
        await expect(modal(page).locator('#places-filter-count')).toHaveText('4 ze 6');
        // Together with the search.
        await modal(page).locator('#places-filter').fill('ch');
        await expect.poll(() => shownKeys(page)).toEqual(['chmelnik', 'chvojkov']);
    });

    test('a redraw keeps the filter; opening on a place the filter hides shows the whole list', async ({ page }) => {
        await setup(page);
        await open(page);
        await noneChip(page).click();
        await modal(page).locator('#places-filter').fill('capkov');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov']);

        // A rename or a pin redraws the dialog: the filter stays.
        await page.evaluate(() => window.Strom.UI.refreshPlacesManager());
        await expect(modal(page).locator('#places-filter')).toHaveValue('capkov');
        await expect(noneChip(page)).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov']);

        // Opened on Hlinsko (it has coordinates and the search hides it): the filter goes, its row is open.
        await page.evaluate(() => window.Strom.UI.refreshPlacesManager('hlinsko'));
        const row = modal(page).locator('.place-row[data-key="hlinsko"]');
        await expect(row).toBeVisible();
        await expect(row.locator('.place-search')).toBeVisible();
        await expect(modal(page).locator('#places-filter')).toHaveValue('');
        await expect(noneChip(page)).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => shownKeys(page)).toHaveLength(6);

        // A fresh open on a place starts with the whole list too.
        await modal(page).locator('#places-filter').fill('ivan');
        await page.evaluate(() => window.Strom.UI.closePlacesManager());
        await open(page, 'chvojkov');
        await expect(modal(page).locator('.place-row[data-key="chvojkov"] .place-search')).toBeVisible();
        await expect(modal(page).locator('#places-filter')).toHaveValue('');
        await expect.poll(() => shownKeys(page)).toHaveLength(6);
    });

    test('the sort: by state, by name or by number of people; it stays for the next open', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const by = (n: string) => dm.getAllPersons().find(p => p.firstName === n)!.id;
            dm.updatePerson(by('Marie'), { deathPlace: 'Hlinsko' });
            dm.updatePerson(by('Petra'), { deathPlace: 'Hlinsko' });
            dm.updatePerson(by('Hana'), { deathPlace: 'Ivančice' });
        });
        await open(page);
        const sort = modal(page).locator('#places-sort');
        await expect(sort).toHaveValue('state');
        await expect(sort).toHaveAttribute('aria-label', 'Řazení');
        await expect(sort.locator('option')).toHaveText(['Podle stavu', 'Podle názvu', 'Podle počtu lidí']);

        // A row's open search stays open while the rows move.
        await modal(page).locator('.place-row[data-key="chvojkov"] .place-change').click();
        await sort.selectOption('people');
        await expect.poll(() => shownKeys(page)).toEqual(['hlinsko', 'ivancice', 'cetkovice', 'capkov', 'chmelnik', 'chvojkov']);
        await expect(modal(page).locator('.place-row[data-key="chvojkov"] .place-search')).toBeVisible();

        await sort.selectOption('state');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov', 'chmelnik', 'chvojkov', 'ivancice', 'cetkovice', 'hlinsko']);
        // Together with the search.
        await modal(page).locator('#places-filter').fill('c');
        await expect.poll(() => shownKeys(page)).toEqual(['capkov', 'chmelnik', 'chvojkov', 'ivancice', 'cetkovice']);

        // Closed and opened again: the same sort (the settings keep it), also after a redraw.
        await sort.selectOption('people');
        await page.evaluate(() => window.Strom.UI.closePlacesManager());
        await open(page);
        await expect(sort).toHaveValue('people');
        expect(await shownKeys(page)).toEqual(['hlinsko', 'ivancice', 'cetkovice', 'capkov', 'chmelnik', 'chvojkov']);
        await page.evaluate(() => window.Strom.UI.refreshPlacesManager());
        await expect(sort).toHaveValue('people');
        expect(await page.evaluate(() => window.Strom.SettingsManager.getPlacesSort())).toBe('people');

        await sort.selectOption('name');
        await expect.poll(() => shownKeys(page)).toEqual(['cetkovice', 'capkov', 'hlinsko', 'chmelnik', 'chvojkov', 'ivancice']);
    });

    test.describe('phone', () => {
        test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        test('the sort fits inside the screen, 44 px to tap, nothing in the bar overflows', async ({ page }) => {
            await setup(page);
            await open(page);
            await expect(modal(page).locator('#places-sort')).toBeVisible();
            const box = await page.evaluate(() => {
                const bar = document.querySelector('#places-modal .places-bar')!;
                const s = document.querySelector('#places-sort')!.getBoundingClientRect();
                return { right: s.right, left: s.left, h: s.height, vw: window.innerWidth, over: bar.scrollWidth - bar.clientWidth };
            });
            expect(box.left).toBeGreaterThanOrEqual(0);
            expect(box.right).toBeLessThanOrEqual(box.vw);
            expect(box.h).toBeGreaterThanOrEqual(44);
            expect(box.over).toBeLessThanOrEqual(0);
        });
        test('the search and the sort share one row; the state chips scroll in theirs, 44 px to tap', async ({ page }) => {
            await setup(page);
            await open(page);
            await expect(noneChip(page)).toBeVisible();
            const box = await page.evaluate(() => {
                const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
                const search = r('#places-modal .hm-search'), sort = r('#places-sort'), chip = r('#places-modal .places-chip[data-filter="none"]');
                const chips = document.querySelector('#places-modal .places-chips') as HTMLElement;
                return {
                    searchTop: search.top, sortTop: sort.top, chipH: chip.height, searchH: search.height,
                    chipsWrap: getComputedStyle(chips).flexWrap, chipsRight: chips.getBoundingClientRect().right, vw: window.innerWidth,
                };
            });
            expect(Math.abs(box.searchTop - box.sortTop)).toBeLessThan(6);
            expect(box.chipsWrap).toBe('nowrap');
            expect(box.chipsRight).toBeLessThanOrEqual(box.vw);
            expect(box.chipH).toBeGreaterThanOrEqual(44);
            expect(box.searchH).toBeGreaterThanOrEqual(44);
        });
    });
});
