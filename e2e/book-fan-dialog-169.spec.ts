/**
 * The ancestor fan in the family book's dialog (spec 169 U2 §1, §6, §7): the row "Ancestor fan" after the family
 * line tree, off by default; turned on it keeps the preset and shows its options under it (the centre ▾ only in a
 * book without a main person, the generations − n + within 4–6, the hint, at 6 generations its own). In German at
 * 1440, 1024, a phone held sideways (844 × 390) and a phone (390), light and dark, with a long centre's name: the
 * options never overflow and the touch targets are ≥ 44 px under (pointer: coarse). The unavailable states (a book
 * of a house, a main person without parents), a chosen centre without parents (the note, the steps disabled), the
 * outline's row after "How to read this book", the estimate +1 page, the phone's summary and the centre kept when
 * the book turns from a person to the whole tree. With SNIMKY_DIR set the screenshots are kept there. Invented
 * names only (e2e/rods-fixture.ts).
 */

import { test, expect, Page, Locator } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from './helpers.js';
import { rodsTree } from './rods-fixture.js';

type Theme = 'light' | 'dark';

/** The Brandvold tree (the long surname: "Mikael Brandvold-Ekhammarsson Lindenau"), houses numbered when asked. */
async function setup(page: Page, o: { lang?: 'en' | 'de'; theme?: Theme; houses?: boolean } = {}): Promise<string> {
    await openApp(page);
    const data = rodsTree({ long: true });
    if (o.houses) for (const id of ['b1', 'b2', 'b5']) data.persons[id].birthAddress = 'čp. 16';
    const treeId = await page.evaluate(async ({ data, lang, theme }) => {
        const S = window.Strom;
        const id = await S.DataManager.importAsNewTree(data, 'Brandvold');
        S.UI.updateTreeSwitcher?.();
        S.TreeRenderer.setFocus(data.defaultPersonId);
        await S.TreeRenderer.renderAsync();
        if (lang !== 'en') S.UI.setLanguage(lang as never);
        S.SettingsManager.setTheme(theme);
        return id as string;
    }, { data, lang: o.lang ?? 'en', theme: o.theme ?? 'light' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', o.theme ?? 'light');
    return treeId;
}

async function openDialog(page: Page): Promise<Locator> {
    await page.evaluate(() => window.Strom.UI.showBookDialog());
    const dialog = page.locator('#book-modal');
    await expect(dialog).toHaveClass(/active/);
    return dialog;
}

const fanRow = (dialog: Locator): Locator => dialog.locator('.book-part[data-part="fan"]');
const fanOpts = (dialog: Locator): Locator => dialog.locator('[data-part-wrap="fan"] .book-fan-opts');
/** A person through the open popover's search. */
async function pick(page: Page, name: string): Promise<void> {
    const pop = page.locator('#book-modal .tov-pop');
    await pop.locator('.tov-pop-search').fill(name);
    await pop.locator('.tov-pop-row', { hasText: name }).first().click();
}
const preset = (dialog: Locator, p: string): Locator => dialog.locator(`.book-presets [data-preset="${p}"]`);

async function shot(page: Page, name: string): Promise<void> {
    const dir = process.env.SNIMKY_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: join(dir, `kniha-dialog-vejir-${name}.png`) });
}

/** How far the fan's options, their lines and the centre's button run over their own width (≤ 0: none). */
async function overflow(dialog: Locator): Promise<number> {
    return dialog.locator('[data-part-wrap="fan"]').evaluate(wrap => {
        const els = [wrap, ...wrap.querySelectorAll<HTMLElement>('.book-fan-opts, .book-fan-line, .book-person-btn')];
        const own = Math.max(...els.map(el => el.scrollWidth - el.clientWidth));
        // Nothing past the dialog's options column either.
        const col = wrap.closest<HTMLElement>('.book-dlg-opts, .book-dlg-main')!.getBoundingClientRect();
        const past = Math.max(...els.map(el => el.getBoundingClientRect().right - col.right));
        return Math.max(own, past);
    });
}

const DEVICES = [
    { name: '1440', use: { viewport: { width: 1440, height: 900 } }, phone: false, touch: false },
    { name: '1024', use: { viewport: { width: 1024, height: 768 } }, phone: false, touch: false },
    { name: '844x390', use: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, phone: true, touch: true },
    { name: '390', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, phone: true, touch: true },
] as const;

for (const device of DEVICES) {
    for (const theme of ['light', 'dark'] as const) {
        test.describe(`book dialog: the ancestor fan row (de, ${device.name}, ${theme})`, () => {
            test.use(device.use);

            test('off by default; on: the preset stays, the options fit, the steps 4–6', async ({ page }) => {
                await setup(page, { lang: 'de', theme });
                const dialog = await openDialog(page);
                await expect(preset(dialog, 'family')).toHaveAttribute('aria-checked', 'true');
                if (device.phone) {
                    // The phone's summary counts the fan as a part ("n von 14").
                    const before = await dialog.locator('[data-sum="parts"]').textContent();
                    expect(before).toMatch(/ von 14$/);
                    if (device.name === '390' && theme === 'dark') await shot(page, '390-souhrn-tmavy');
                    await dialog.locator('[data-sub-open="parts"]').click();
                    await expect(dialog.locator('.book-sub-title')).toHaveText('Teile des Buchs');
                }
                // After the family line tree, off, its options hidden.
                await expect(dialog.locator('.book-parts > *').nth(2)).toHaveAttribute('data-part-wrap', 'fan');
                await expect(fanRow(dialog).locator('.book-part-t')).toHaveText('Ahnenfächer');
                await expect(fanRow(dialog).locator('input')).not.toBeChecked();
                await expect(fanOpts(dialog)).toBeHidden();

                await fanRow(dialog).locator('input').check();
                await expect(fanOpts(dialog)).toBeVisible();
                await expect(preset(dialog, 'family')).toHaveAttribute('aria-checked', 'true');
                // The whole tree has no main person: the centre is the person in focus.
                const center = fanOpts(dialog).locator('[data-fan-center]');
                await expect(center).toBeVisible();
                await expect(center.locator('.book-fan-name')).toHaveText('Mikael Brandvold-Ekhammarsson Lindenau (1958–)');
                await expect(fanOpts(dialog).locator('.book-person-l')).toHaveText(['Person in der Mitte:', 'Generationen:']);
                await expect(fanOpts(dialog).locator('.book-fan-n')).toHaveText('5');
                await expect(fanOpts(dialog).locator('.book-fan-hint')).toHaveText('Halber Fächer auf einer A4-Seite im Querformat.');
                // The long name is cut inside its button (ellipsis), never past the column.
                expect(await overflow(dialog)).toBeLessThanOrEqual(0.5);
                const cut = await center.locator('.book-fan-name').evaluate(el => getComputedStyle(el).textOverflow);
                expect(cut).toBe('ellipsis');
                if (device.touch) {
                    for (const el of [center, fanOpts(dialog).locator('[data-fan-gen="-1"]'), fanOpts(dialog).locator('[data-fan-gen="1"]')]) {
                        const box = (await el.boundingBox())!;
                        expect(box.height).toBeGreaterThanOrEqual(44);
                    }
                    const step = (await fanOpts(dialog).locator('[data-fan-gen="1"]').boundingBox())!;
                    expect(step.width).toBeGreaterThanOrEqual(44);
                }
                if (theme === 'light') {
                    if (device.name === '1440') await shot(page, '1440-de');
                    if (device.name === '1024') await shot(page, '1024-de');
                    if (device.name === '390') await shot(page, '390-casti-de');
                } else if (device.name === '844x390') {
                    await fanOpts(dialog).scrollIntoViewIfNeeded();
                    await shot(page, '844x390-tmavy');
                }

                // + to 6: its hint, + disabled; − down to 4, − disabled.
                const more = fanOpts(dialog).locator('[data-fan-gen="1"]');
                const fewer = fanOpts(dialog).locator('[data-fan-gen="-1"]');
                await expect(more).toHaveAttribute('aria-label', 'Mehr Generationen');
                await more.click();
                await expect(fanOpts(dialog).locator('.book-fan-n')).toHaveText('6');
                await expect(more).toBeDisabled();
                await expect(fanOpts(dialog).locator('.book-fan-hint')).toHaveText('Bei 6 Generationen zeigt der äußere Ring nur Namen.');
                await fewer.click();
                await fewer.click();
                await expect(fanOpts(dialog).locator('.book-fan-n')).toHaveText('4');
                await expect(fewer).toBeDisabled();
                await expect(more).toBeEnabled();
                await expect(preset(dialog, 'family')).toHaveAttribute('aria-checked', 'true');
                expect(await overflow(dialog)).toBeLessThanOrEqual(0.5);
                if (device.phone) {
                    await dialog.locator('.book-sub-back').click();
                    await expect(dialog.locator('[data-sum="parts"]')).toHaveText(/ von 14$/);
                }
            });
        });
    }
}

test.describe('book dialog: the ancestor fan\'s states (en, 1440)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the outline, the estimate +1, memory, a book of a person and the centre kept for the whole tree', async ({ page }) => {
        const treeId = await setup(page);
        const dialog = await openDialog(page);
        const pages = async (): Promise<number> => Number((await dialog.locator('.book-estimate').textContent())!.match(/about (\d+) page/)![1]);
        const outline = dialog.locator('.book-outline li > span:first-child');
        await expect(outline.first()).toBeVisible();
        const before = await pages();
        await expect(outline).not.toContainText(['Ancestor fan']);
        await fanRow(dialog).locator('input').check();
        await expect.poll(pages).toBe(before + 1);
        // Its row after "How to read this book" (the facts' marks are on by default).
        const texts = await outline.allTextContents();
        expect(texts.indexOf('Ancestor fan')).toBe(texts.indexOf('How to read this book') + 1);
        await fanOpts(dialog).locator('[data-fan-gen="1"]').click();
        await expect(fanOpts(dialog).locator('.book-fan-n')).toHaveText('6');
        const mem = await page.evaluate((id) => JSON.parse(localStorage.getItem(`strom.book.${id}`) ?? 'null'), treeId);
        expect(mem.parts.fan).toBe(true);
        expect(mem.fanGenerations).toBe(6);

        // A book of ancestors of a person: its main person is the centre, no choice.
        await dialog.locator('input[name="book-kind"][value="ancestors"]').check();
        await dialog.locator('.book-sel-person .book-person-btn').click();
        await pick(page, 'Johan');
        await expect(dialog.locator('.book-sel-person .book-person-name')).toHaveText(/^Johan Brandvold/);
        await expect(fanOpts(dialog)).toBeVisible();
        await expect(fanOpts(dialog).locator('.book-fan-center')).toBeHidden();
        await expect(fanOpts(dialog).locator('.book-fan-n')).toHaveText('6');
        // To the whole tree: the fan keeps the centre it had.
        await dialog.locator('input[name="book-kind"][value="tree"]').check();
        await expect(fanOpts(dialog).locator('[data-fan-center] .book-fan-name')).toHaveText(/^Johan Brandvold/);
        const mem2 = await page.evaluate((id) => JSON.parse(localStorage.getItem(`strom.book.${id}`) ?? 'null'), treeId);
        expect(mem2.fanCenter).toBe('b8');
    });

    test('a chosen centre without parents: the note, the steps disabled; a person without parents: the row unavailable', async ({ page }) => {
        await setup(page);
        const dialog = await openDialog(page);
        await fanRow(dialog).locator('input').check();
        // The centre through its popover: Gudmund Hollberg has no recorded parents.
        await fanOpts(dialog).locator('[data-fan-center]').click();
        await pick(page, 'Gudmund');
        await expect(fanOpts(dialog).locator('.book-fan-name')).toHaveText(/^Gudmund Hollberg/);
        await expect(fanRow(dialog).locator('input')).toBeChecked();
        await expect(fanRow(dialog).locator('.book-part-r')).toHaveText('');
        await expect(fanOpts(dialog).locator('.book-fan-hint')).toHaveText(/has no known parents; the fan is not printed\.$/);
        await expect(fanOpts(dialog).locator('[data-fan-gen="1"]')).toBeDisabled();
        await expect(fanOpts(dialog).locator('[data-fan-gen="-1"]')).toBeDisabled();
        await expect(dialog.locator('.book-outline')).not.toContainText('Ancestor fan');
        await shot(page, '1440-bez-rodicu');

        // A book of descendants of him: the row unavailable with its reason, its options away.
        await dialog.locator('input[name="book-kind"][value="descendants"]').check();
        await dialog.locator('.book-sel-person .book-person-btn').click();
        await pick(page, 'Gudmund');
        await expect(fanRow(dialog)).toHaveClass(/is-off/);
        await expect(fanRow(dialog).locator('input')).toBeDisabled();
        await expect(fanRow(dialog).locator('.book-part-r')).toHaveText(/has no known parents\.$/);
        await expect(fanOpts(dialog)).toBeHidden();
    });

    test('a book of a house: the row unavailable with its reason', async ({ page }) => {
        await setup(page, { houses: true });
        const dialog = await openDialog(page);
        await fanRow(dialog).locator('input').check();
        await expect(fanOpts(dialog)).toBeVisible();
        await dialog.locator('input[name="book-kind"][value="house"]').check();
        await expect(fanRow(dialog)).toHaveClass(/is-off/);
        await expect(fanRow(dialog).locator('.book-part-r')).toHaveText('A house book has no fan: a house has no one person in the centre.');
        await expect(fanOpts(dialog)).toBeHidden();
    });
});
