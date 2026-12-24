import { readFile } from 'node:fs/promises';
import { test, expect, type Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * The Houses view of the Table (spec 198): the Rows switch gets Houses with its count; a house's number opens its
 * page; the filter and the CSV as in the other views, the CSV without what the last ~100 years say of a house;
 * a tree without houses shows its empty state; on a phone the type sheet, the row's sheet and nothing wider than 390.
 */

const person = (id: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });

const at = (town: string, no: string, born: string, died?: string) => ({
    birthPlace: town, birthAddress: `čp. ${no}`, birthDate: born, ...(died ? { deathPlace: town, deathAddress: `čp. ${no}`, deathDate: died } : {}),
});

const PERSONS = {
    a: person('a', 'Radovan', 'Želvíř', at('Horní Lhotka', '12', '1810', '1874')),
    b: person('b', 'Kvido', 'Želvíř', at('Horní Lhotka', '12', '1846', '1901')),
    c: person('c', 'Čeněk', 'Krápala', at('Horní Lhotka', '3', '1820', '1880')),
    d: person('d', 'Vendelín', 'Šlapetný', at('Bělokamen', '7', '1790', '1851')),
    // The living: one in a house with history, one the only person of a house.
    e: person('e', 'Mareth', 'Oskvelt', at('Horní Lhotka', '12', '1988')),
    f: person('f', 'Ferdan', 'Oskvelt', at('Bělokamen', '44', '1991')),
};
const HOUSES = { 'horni lhotka|3': { name: 'U Krápalů' } };

const tv = (page: Page, sel: string) => page.locator(`#table-container ${sel}`);
const row = (page: Page, id: string) => tv(page, `.tv-body .tv-row[data-key="h:${id}"]`);
const status = (page: Page) => tv(page, '.tv-status-count');

async function openTable(page: Page, opts: { phone?: boolean; persons?: Record<string, unknown> } = {}): Promise<void> {
    await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
    await openApp(page);
    const persons = opts.persons ?? PERSONS;
    await page.evaluate(async ({ persons, houses }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {}, houses } as never, 'Želvíř');
        await window.Strom.TreeRenderer.setFocus('a' as never);
    }, { persons, houses: HOUSES });
    if (opts.phone) await page.locator('#bb-view-table').tap();
    else await page.locator('#bb-view-table:visible, #view-mode-table:visible').first().click();
    await expect(status(page)).toContainText(`of ${Object.keys(persons).length} `);
}

test.describe('desktop (1440)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Houses rows, a house\'s number opens its page, the search', async ({ page }) => {
        await openTable(page);
        const seg = tv(page, '.tv-rowtype [data-rowtype="houses"]');
        await expect(seg).toHaveAttribute('aria-label', 'Houses, 4');
        await seg.click();
        await expect(status(page)).toHaveText('4 of 4 houses');
        await expect(tv(page, '.tv-headrow .tv-headcell')).toHaveCount(6);
        await expect(row(page, 'horni lhotka|3')).toContainText('U Krápalů');
        await expect(row(page, 'horni lhotka|12')).toContainText('1810–1988');
        // In the order of the Houses window: by town, then by number.
        const order = await tv(page, '.tv-body .tv-row').evaluateAll(els => els.map(el => (el as HTMLElement).dataset.key));
        expect(order).toEqual(['h:belokamen|7', 'h:belokamen|44', 'h:horni lhotka|3', 'h:horni lhotka|12']);

        await tv(page, '.tv-search input').fill('Krápal');
        await expect(status(page)).toHaveText('1 of 4 houses');

        await row(page, 'horni lhotka|3').locator('.tv-house').click();
        await expect(page.locator('[data-house="horni lhotka|3"]:visible').first()).toBeVisible();
        await expect(page.locator('.modal-overlay.active, .modal-overlay:visible').first()).toContainText('U Krápalů');
    });

    test('the CSV protects as the house\'s page: no recent year, no house of the living alone', async ({ page }) => {
        await openTable(page);
        await tv(page, '.tv-rowtype [data-rowtype="houses"]').click();
        await tv(page, '.tv-export-btn').click();
        const panel = page.locator('.tv-fpanel.tv-xpanel');
        await expect(panel.locator('.tv-xwhat')).toContainText('without people and events of the last 100 years or so');
        const csvOf = async (): Promise<string> => {
            const [d] = await Promise.all([page.waitForEvent('download'), panel.locator('.tv-fpanel-apply').click()]);
            return readFile(await d.path(), 'utf8');
        };
        const safe = await csvOf();
        expect(safe).toContain('1810–1901');
        expect(safe).not.toContain('1988');
        expect(safe).not.toMatch(/čp\.\s44/);

        await tv(page, '.tv-export-btn').click();
        await panel.locator('.pv [data-pv-mode]').first().click();
        const full = await csvOf();
        expect(full).toContain('1810–1988');
        expect(full).toMatch(/čp\.\s44/);
    });

    test('a tree without houses says so', async ({ page }) => {
        await openTable(page, { persons: { a: person('a', 'Radovan', 'Želvíř', { birthPlace: 'Horní Lhotka', birthDate: '1810' }) } });
        await tv(page, '.tv-rowtype [data-rowtype="houses"]').click();
        await expect(page.locator('#table-container')).toContainText('There is no house in the tree');
    });
});

test('five row types: the bar\'s first row stays one line at 1024 in de and pl', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 800 });
    await openTable(page);
    for (const lang of ['de', 'pl', 'en']) {
        await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
        await tv(page, '.tv-rowtype [data-rowtype="houses"]').click();
        await expect.poll(() => tv(page, '.tv-bar-row1').evaluate(row => {
            const mids = [...row.children].map(e => e.getBoundingClientRect()).filter(r => r.width > 0).map(r => r.top + r.height / 2);
            return row.scrollWidth <= row.clientWidth && Math.max(...mids) - Math.min(...mids) < 10;
        }), lang).toBe(true);
    }
});

test.describe('phone (390)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the type sheet, the row\'s sheet with Open house, nothing wider than the screen', async ({ page }) => {
        await openTable(page, { phone: true });
        await tv(page, '.tv-rowtype-btn').tap();
        await page.locator('.bottom-sheet, .context-sheet, [role="dialog"], [role="menu"]').getByText('Houses', { exact: true }).last().tap();
        await expect(status(page)).toContainText('of 4 houses');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        await row(page, 'horni lhotka|3').locator('.tv-house').tap();
        await expect(page.locator('[data-house="horni lhotka|3"]:visible').first()).toBeVisible();
    });
});

/** A long number ends in "…" inside its cell as the town does, the whole of it in the cell's tooltip. */
for (const width of [390, 1024]) {
    test.describe(`a long house number (${width})`, () => {
        test.use({ viewport: { width, height: 800 }, ...(width === 390 ? { hasTouch: true, isMobile: true } : {}) });

        test('ends in "…", whole in the tooltip', async ({ page }) => {
            const long = '18, dolní mlýn u staré lípy';
            await openTable(page, { phone: width === 390, persons: { a: person('a', 'Radovan', 'Želvíř', at('Horní Lhotka', long, '1810', '1874')) } });
            await page.evaluate(() => {
                (document.querySelector('#table-container .tv-rowtype [data-rowtype="houses"]') as HTMLElement | null)?.click();
            });
            if (width === 390) {
                await tv(page, '.tv-rowtype-btn').tap();
                await page.locator('.bottom-sheet, .context-sheet, [role="dialog"], [role="menu"]').getByText('Houses', { exact: true }).last().tap();
            }
            const house = tv(page, '.tv-body .tv-row .tv-house').first();
            await expect(house).toBeVisible();
            const box = await house.evaluate(el => {
                const cell = el.closest('.tv-cell')!;
                const cs = getComputedStyle(el);
                return {
                    cut: el.scrollWidth > el.clientWidth, overflow: cs.textOverflow, hidden: cs.overflowX,
                    inside: el.getBoundingClientRect().right <= cell.getBoundingClientRect().right - parseFloat(getComputedStyle(cell).paddingRight) + 0.5,
                    title: (cell as HTMLElement).title,
                };
            });
            expect(box).toMatchObject({ cut: true, overflow: 'ellipsis', hidden: 'hidden', inside: true });
            expect(box.title).toContain(long);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/domy-${width}.png` });
        });
    });
}
