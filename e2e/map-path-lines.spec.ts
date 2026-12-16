import { test, expect, Page } from '@playwright/test';
import { stubTiles, seedPathTree, setYear, choosePerson } from './map-path-fixture.js';

/**
 * The lines legend of the ancestors' path, spec 145 T19 §5–§7: a pinned line
 * says so in a state line under the head ("Highlighted line: X · Only this
 * line · Clear ×"), each line's box hides its lines (the trunk stays, drawn
 * thinner), "Only this" hides the others and frames the map anew, "All lines"
 * brings them back; folded, the chip carries the state and × beside it; on a
 * phone the same chipset stands above the time bar. Invented names only
 * (map-path-fixture: Quillfen in quarter 0, Zandmeer in quarter 1).
 */

const lineCount = (page: Page, cls: string) => page.locator(`path.map-path-line[data-cls="${cls}"]`).count();
const center = (page: Page) => page.evaluate(() => {
    const c = window.Strom.UI.mapCenter!;
    return { lat: c.lat, lon: c.lon, zoom: window.Strom.UI.mapZoom };
});

test('a pinned line says so under the head; a box hides a line with the trunk staying; Only this frames the map; All lines brings them back; folded, the chip carries the state and ×', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await setYear(page, 1950);
    const legend = page.locator('.map-lines-legend');
    await expect(legend).toBeVisible();
    const rows = legend.locator('button.map-lines-row');
    await expect(rows).toHaveCount(2);
    // The rows are selection rows (sel-opt, form row); a line's item: its box, its row, Only this.
    await expect(rows.nth(0)).toHaveClass(/sel-opt/);
    await expect(rows.nth(0)).toHaveAttribute('data-sel-form', 'row');
    await expect(legend.locator('.map-lines-vis')).toHaveCount(2);
    await expect(legend.locator('.map-lines-state')).toHaveCount(0);
    const trunk = await lineCount(page, 'trunk');
    expect(trunk).toBeGreaterThan(0);
    expect(await lineCount(page, 'q0')).toBe(1);
    const trunkWidth = () => page.locator('path.map-path-line[data-cls="trunk"]').first().getAttribute('stroke-width').then(Number);
    expect(await trunkWidth()).toBe(4.5);

    // Pin: the state line under the head, "Clear ×" lets go.
    await rows.nth(0).click();
    const state = legend.locator('.map-lines-state');
    await expect(state).toContainText('Highlighted line: Quillfen');
    await expect(state.getByRole('button', { name: 'Only this line' })).toBeVisible();
    await state.getByRole('button', { name: 'Clear ×' }).click();
    await expect(legend.locator('.map-lines-state')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();
    await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'false');

    // A box hides its line: no line of it on the map, the trunk stays (thinner), the map is not framed anew.
    const before = await center(page);
    const box0 = legend.getByRole('checkbox', { name: 'Show the Quillfen line' });
    await expect(box0).toHaveAttribute('aria-checked', 'true');
    await box0.click();
    await expect(legend.getByRole('checkbox', { name: 'Show the Quillfen line' })).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => lineCount(page, 'q0')).toBe(0);
    expect(await lineCount(page, 'q1')).toBe(1);
    expect(await lineCount(page, 'trunk')).toBe(trunk);
    expect(await trunkWidth()).toBe(3);
    expect(await center(page)).toEqual(before);
    await expect(legend.locator('.map-lines-item.is-hidden')).toHaveCount(1);
    await expect(legend.locator('.map-lines-state')).toContainText('1 of 2 lines shown');
    await expect(legend.locator('.map-lines-row').last()).toContainText('always shown, thinner');

    // All lines: everything back, the map framed on the whole path.
    await legend.locator('.map-lines-state').getByRole('button', { name: 'All lines' }).click();
    await expect.poll(() => lineCount(page, 'q0')).toBe(1);
    expect(await trunkWidth()).toBe(4.5);
    await expect(legend.locator('.map-lines-state')).toHaveCount(0);

    // Only this (on hover beside the row): the other line hidden, the pin gone, the map framed on what is left.
    const whole = await center(page);
    await rows.nth(1).click();
    await legend.locator('.map-lines-item').nth(1).hover();
    const only = legend.locator('.map-lines-only[data-key="q1"]');
    await expect(only).toBeVisible();
    await only.click();
    await expect.poll(() => lineCount(page, 'q0')).toBe(0);
    expect(await lineCount(page, 'q1')).toBe(1);
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();
    expect(await center(page)).not.toEqual(whole);
    await expect(legend.locator('.map-lines-state')).toContainText('1 of 2 lines shown');

    // Folded: the chip, its state "only Zandmeer" and × that shows every line again.
    await legend.locator('.map-lines-collapse').click();
    await expect(legend).toHaveCount(0);
    const chipset = page.locator('.map-lines-chipset');
    await expect(chipset).toBeVisible();
    await expect(chipset.locator('.map-lines-chip')).toContainText('Family lines (2)');
    await expect(chipset.locator('.map-lines-chip-state')).toHaveText('only Zandmeer');
    const x = chipset.getByRole('button', { name: 'All lines' });
    await x.click();
    await expect.poll(() => lineCount(page, 'q0')).toBe(1);
    await expect(page.locator('.map-lines-chipset')).toHaveCount(0);
    await expect(page.locator('.map-lines-chip')).toBeVisible();
    await expect(page.locator('.map-lines-chip')).toBeFocused();

    // Folded with a pinned line: its name beside the chip, × lets go; Escape too.
    await page.evaluate(() => window.Strom.UI.toggleMapLineFocus(0));
    await expect(chipset.locator('.map-lines-chip-state')).toHaveText('Quillfen');
    await chipset.getByRole('button', { name: 'Clear' }).click();
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();
    await expect(page.locator('.map-lines-chipset')).toHaveCount(0);

    // A pinned line that goes hidden lets go; pinning a hidden line shows it again.
    await page.locator('.map-lines-chip').click();
    await expect(legend).toBeVisible();
    await rows.nth(0).click();
    await legend.getByRole('checkbox', { name: 'Show the Quillfen line' }).click();
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();
    await expect.poll(() => lineCount(page, 'q0')).toBe(0);
    await rows.nth(0).click();
    await expect.poll(() => lineCount(page, 'q0')).toBe(1);
    await expect(legend.getByRole('checkbox', { name: 'Show the Quillfen line' })).toHaveAttribute('aria-checked', 'true');

    // Another colouring shows every line again.
    await legend.getByRole('checkbox', { name: 'Show the Zandmeer line' }).click();
    await expect.poll(() => lineCount(page, 'q1')).toBe(0);
    await legend.getByRole('button', { name: 'Eighths' }).click();
    await expect(legend.locator('.map-lines-item.is-hidden')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.UI.mapLineHidden.size)).toBe(0);
});

for (const theme of ['light', 'dark'] as const) {
    test.describe(`a phone in German (${theme})`, () => {
        test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

        test('the chipset above the time bar carries the state and ×; the sheet has 44 px boxes and no Only this beside the rows', async ({ page }) => {
            await stubTiles(page);
            await seedPathTree(page);
            await page.evaluate(t => window.Strom.SettingsManager.setTheme(t), theme);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            await choosePerson(page, 'Quillfen', /Tamsin/);
            await setYear(page, 1950);
            const chip = page.locator('.map-lines-chip');
            await expect(chip).toBeVisible();
            await chip.click();
            const sheet = page.getByRole('dialog', { name: 'Stammlinien' });
            await expect(sheet).toBeVisible();
            const box = sheet.locator('.map-lines-vis').first();
            const bb = (await box.boundingBox())!;
            expect(Math.round(bb.width)).toBeGreaterThanOrEqual(44);
            expect(Math.round(bb.height)).toBeGreaterThanOrEqual(48);
            await expect(sheet.locator('.map-lines-item .map-lines-only').first()).toBeHidden();
            // A pinned line: Only this through the state line.
            await sheet.locator('button.map-lines-row').nth(1).click();
            const state = sheet.locator('.map-lines-state');
            await expect(state).toContainText('Hervorgehoben: Stammlinie Zandmeer');
            await state.getByRole('button', { name: 'Nur diese Linie' }).click();
            await expect.poll(() => lineCount(page, 'q0')).toBe(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
            const inner = await sheet.evaluate(el => [...el.querySelectorAll<HTMLElement>('*')].filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX === 'visible').length);
            expect(inner).toBe(0);
            await page.keyboard.press('Escape');
            await expect(sheet).toBeHidden();

            // The chipset: the chip, "nur Zandmeer", ×; above the time bar, inside the screen.
            const chipset = page.locator('.map-lines-chipset');
            await expect(chipset).toBeVisible();
            await expect(chipset.locator('.map-lines-chip-state')).toHaveText('nur Zandmeer');
            const cb = (await chipset.boundingBox())!;
            const tb = (await page.locator('#map-timebar').boundingBox())!;
            expect(cb.y + cb.height).toBeLessThanOrEqual(tb.y);
            expect(cb.x + cb.width).toBeLessThanOrEqual(390);
            const x = chipset.getByRole('button', { name: 'Alle Stammlinien' });
            expect(Math.round((await x.boundingBox())!.width)).toBeGreaterThanOrEqual(44);
            await x.click();
            await expect.poll(() => lineCount(page, 'q0')).toBe(1);
            await expect(page.locator('.map-lines-chipset')).toHaveCount(0);
        });
    });
}
