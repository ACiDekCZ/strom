/**
 * The screens of custom list rules at every size (spec 136 §14): the builder
 * with three levels, Family of a person and a place with its surroundings
 * (the long name "Bětka Ostrovidová-Quellmoserová" and a long place name),
 * the catalog of conditions, the template menu, the person choice, a row's ⋯
 * and the list's detail with the rule in words and its origin - at 390 × 844
 * (touch), 1024 × 768, 1440 × 900 and a phone held sideways (844 × 390), light
 * and dark, English and German. Nothing is wider inside than its box
 * (scrollWidth), the parts of a row do not overlap, the page does not scroll
 * sideways and a phone's controls are at least 44 px high. On a computer each
 * menu is checked open (its button scrolled into view first, as a scroll of the
 * dialog closes it) and styled as a menu: its rows span its width, left
 * aligned, with no frame and no fill; the catalog's search is the flat field
 * on top. The German shots
 * at 1440, 1024 and 390, light and dark, go to SHOTS when it is set (the
 * review folder; test-results is wiped at every run). Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { form, lists, menuFaults, noOverflow, openList, openMenu, overlapping, seedFamily, smallTargets, LONG_NAME, LONG_PLACE } from './list-rules-seed';

const SHOTS = process.env.STROM_LIST_RULES_SHOTS ?? '';

const SIZES = [
    { name: '390', viewport: { width: 390, height: 844 }, touch: true },
    { name: '1024', viewport: { width: 1024, height: 768 }, touch: false },
    { name: '1440', viewport: { width: 1440, height: 900 }, touch: false },
    { name: 'sideways', viewport: { width: 844, height: 390 }, touch: true },
] as const;

const ROW_PARTS = '.plr-row .plr-n, .plr-row .plr-pick, .plr-row .plr-k, .plr-row .plr-k2, .plr-row .plr-d, .plr-row .plr-s, .plr-row .sel-seg';

async function shot(page: Page, name: string): Promise<void> {
    if (!SHOTS) return;
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

for (const size of SIZES) {
    for (const scheme of ['light', 'dark'] as const) {
        test.describe(`Custom rules at ${size.name}, ${scheme}`, () => {
            test.use({ viewport: size.viewport, colorScheme: scheme, hasTouch: size.touch, isMobile: size.touch && size.viewport.width < 640 });

            for (const lang of ['en', 'de'] as const) {
                test(`${lang}: the builder with three levels, the catalog, the menus and the detail fit`, async ({ page }) => {
                    await seedFamily(page, lang);
                    const w = size.viewport.width;
                    const tag = `${lang}-${size.name}-${scheme}`;
                    const keep = lang === 'de' && size.name !== 'sideways';
                    // A phone and a phone held sideways choose in a sheet from below.
                    const menu = size.touch ? '.plr-sheet' : '.plr-menu';

                    // The detail: the rule in words, the origin.
                    await openList(page, 'l-wide');
                    const d = lists(page);
                    await expect(d.locator('.pl-rule-v')).toContainText(LONG_NAME);
                    await expect(d.locator('.pl-origin')).toBeVisible();
                    await noOverflow(page, '#person-lists-modal', w);
                    if (keep) await shot(page, `seznamy-detail-${tag}`);

                    // The builder: three levels, Family of a person with the long name, the long place.
                    await d.locator('.pl-rule [data-act="edit-rule"], .pl-rule [data-act="whole-rule"]').first().click();
                    const f = form(page);
                    await expect(f.locator('.plr-row[data-path="1.1"]')).toBeVisible();
                    await expect(f.locator('.plr-row[data-path="0"] [data-pc="person"]')).toContainText(LONG_NAME);
                    await expect(f.locator('.plr-row[data-path="1.0"]')).toContainText(LONG_PLACE);
                    await noOverflow(page, '#person-list-new', w);
                    expect(await overlapping(page, '#person-list-new', ROW_PARTS), 'parts of a row overlap').toEqual([]);
                    if (size.touch) expect(await smallTargets(page, '#person-list-new .plr')).toEqual([]);
                    // A checkbox beside its word, not above it.
                    const chk = await f.locator('.plr-row[data-path="1.0"] .plr-chk').first().evaluate(l => {
                        const a = l.querySelector('input')!.getBoundingClientRect();
                        const b = l.getBoundingClientRect();
                        return Math.abs((a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
                    });
                    expect(chk).toBeLessThan(2);
                    if (keep) await shot(page, `seznamy-builder-${tag}`);

                    // The bottom of the builder (a phone scrolls).
                    await f.locator('.plr-row[data-path="1.1.1"]').scrollIntoViewIfNeeded();
                    await noOverflow(page, '#person-list-new', w);
                    if (keep && w < 640) await shot(page, `seznamy-builder-dole-${tag}`);

                    // The person choice and a row's ⋯.
                    await f.locator('.plr-row[data-path="0"] [data-pc="person"]').click();
                    await expect(page.locator('.tov-pop')).toBeVisible();
                    await noOverflow(page, '.tov-pop', w);
                    await page.keyboard.press('Escape');
                    await expect(page.locator('.tov-pop')).toHaveCount(0);
                    await openMenu(page, f.locator('.plr-row[data-path="1.0"] > .plr-d'), menu);
                    await noOverflow(page, menu, w);
                    if (!size.touch) expect(await menuFaults(page, menu), 'a row\'s ⋯ styled as a menu').toEqual([]);
                    await page.keyboard.press('Escape');
                    // Escape closes the menu (a phone's sheet too) and not the builder under it.
                    await expect(page.locator(menu)).toHaveCount(0);
                    await expect(f).toBeVisible();

                    // The catalog of conditions.
                    await openMenu(page, f.locator('.plr > .plr-add [data-rb="add"]'), menu);
                    await noOverflow(page, menu, w);
                    if (size.touch) expect(await smallTargets(page, menu)).toEqual([]);
                    else expect(await menuFaults(page, menu), 'the catalog styled as a menu').toEqual([]);
                    if (keep) await shot(page, `seznamy-katalog-${tag}`);
                    // Still open after the shot: nothing scrolled the dialog under it.
                    await expect(page.locator(menu)).toBeVisible();
                    await page.keyboard.press('Escape');
                    await page.evaluate(() => window.Strom.UI.closeNewPersonList());

                    // A new list: the template menu.
                    await page.evaluate(() => window.Strom.UI.showNewPersonList());
                    await expect(f).toBeVisible();
                    await openMenu(page, f.locator('.pln-tbtn'), menu);
                    await noOverflow(page, menu, w);
                    if (!size.touch) expect(await menuFaults(page, menu), 'the template menu styled as a menu').toEqual([]);
                    if (keep) await shot(page, `seznamy-sablony-${tag}`);
                    await expect(page.locator(menu)).toBeVisible();
                });
            }
        });
    }
}
