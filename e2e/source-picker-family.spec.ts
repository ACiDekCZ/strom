import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * Spec 178 §6 and §8: "Another page" of a book shows the previous folio and
 * fills Image with the previous one + 1 (× clears it, a link ending with the
 * image follows it); the source picker groups "Recently used", "From the
 * family" (with at whom) and "Others", and an entry titled after another
 * person offers another page of its book as the row's action.
 */

async function family(page: Page, lang: 'en' | 'cs' | 'de' = 'en', width = 1440): Promise<void> {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page);
    await page.evaluate(async (lang) => {
        window.Strom.SettingsManager.setAdvancedFields(true);
        const person = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
            ({ id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });
        await window.Strom.DataManager.importAsNewTree({
            persons: {
                f: person('f', 'Bořek', 'Ostrovid', 'male', { partnerships: ['u1'], childIds: ['k', 'v'] }),
                m: person('m', 'Radmila', 'Ostrovidová', 'female', { partnerships: ['u1'], childIds: ['k', 'v'] }),
                k: person('k', 'Velimír', 'Ostrovid', 'male', { parentIds: ['f', 'm'], birthDate: '1851', birthSourceIds: ['s-velimir'] }),
                v: person('v', 'Vendula', 'Ostrovidová', 'female', { parentIds: ['f', 'm'], birthDate: '1855' }),
                x: person('x', 'Ctimír', 'Lindvallský', 'male', { deathSourceIds: ['s-ctimir'] }),
            },
            partnerships: { u1: { id: 'u1', person1Id: 'f', person2Id: 'm', childIds: ['k', 'v'], sourceIds: ['s-wedding'] } },
            sources: {
                's-velimir': { id: 's-velimir', title: 'Narození – Velimír Ostrovid, 1851', repository: 'Farní archiv Lindvik', callNumber: 'Matrika N 1845–1860',
                    folio: '45', image: '48', url: 'https://example.org/matrika/lindvik-n/48' },
                's-wedding': { id: 's-wedding', title: 'Sňatek – Bořek Ostrovid a Radmila Ostrovidová', repository: 'Farní archiv Lindvik' },
                's-ctimir': { id: 's-ctimir', title: 'Úmrtní záznam – Ctimír Lindvallský', repository: 'Okresní knihovna' },
                's-census': { id: 's-census', title: 'Sčítání lidu 1900', repository: 'Státní archiv' },
                's-land': { id: 's-land', title: 'Pozemková kniha', repository: 'Katastrální archiv' },
            },
        } as never, 'Ostrovidové');
        window.Strom.SettingsManager.noteRecentSource(window.Strom.TreeManager.getActiveTreeId()!, 's-census');
        if (lang !== 'en') window.Strom.UI.setLanguage(lang as never);
    }, lang);
}

async function openBirthPicker(page: Page): Promise<ReturnType<Page['locator']>> {
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('v' as never));
    await page.locator('#birth-sources-group .fact-cite-btn').click();
    const picker = page.locator('#source-picker-modal');
    await expect(picker).toBeVisible();
    return picker;
}

test.describe('the source picker groups (spec 178 §8)', () => {
    test('Recently used, From the family with at whom, Others — none repeated; a search shows one list', async ({ page }) => {
        await family(page);
        const picker = await openBirthPicker(page);
        await expect(picker.locator('.source-picker-section')).toHaveText(['Recently used', 'From the family', 'Others']);
        const rows = picker.locator('.source-picker-row');
        await expect(rows).toHaveCount(5);
        await expect(rows.nth(0)).toContainText('Sčítání lidu 1900');
        // The family's by title: the brother's birth, then the parents' marriage.
        await expect(rows.nth(1)).toContainText('Narození – Velimír Ostrovid, 1851');
        await expect(rows.nth(1).locator('.source-picker-cited')).toHaveText('cited for brother Velimír Ostrovid');
        await expect(rows.nth(2).locator('.source-picker-cited')).toHaveText('cited for the parents');
        await expect(rows.nth(3)).toContainText('Pozemková kniha');
        await expect(rows.nth(4)).toContainText('Úmrtní záznam – Ctimír Lindvallský');
        // Another person's records carry the tag; the parents' marriage names Vendula's parents, not Vendula.
        await expect(rows.nth(1).locator('.source-picker-tag')).toHaveText('another person\'s record');
        await expect(rows.nth(4).locator('.source-picker-tag')).toHaveCount(1);
        await expect(rows.nth(3).locator('.source-picker-tag')).toHaveCount(0);

        await picker.locator('#source-picker-search').fill('a');
        await expect(picker.locator('.source-picker-section')).toHaveCount(0);
        await expect(picker.locator('.source-picker-cited')).toHaveCount(0);
        await expect(picker.locator('.source-picker-tag')).not.toHaveCount(0);
    });

    test('another person\'s record: the row makes another page, "whole record" cites the record itself', async ({ page }) => {
        await family(page);
        let picker = await openBirthPicker(page);
        const kvido = picker.locator('.source-picker-row', { hasText: 'Velimír Ostrovid' });
        await kvido.locator('.source-picker-item').click();
        const editor = page.locator('#source-editor-modal');
        await expect(editor).toBeVisible();
        await expect(editor.locator('#input-source-title')).toHaveValue('Birth – Vendula Ostrovidová, 1855');
        await editor.getByRole('button', { name: 'Cancel' }).click();
        await expect(editor).toBeHidden();

        picker = await openBirthPicker(page);
        await picker.locator('.source-picker-row', { hasText: 'Velimír Ostrovid' }).getByRole('button', { name: 'whole record' }).click();
        await expect(picker).toBeHidden();
        expect(await page.evaluate(() => window.Strom.DataManager.getPerson('v' as never)?.birthSourceIds)).toEqual(['s-velimir']);
    });

    test('in Czech: Z rodiny, u bratra, zápis jiné osoby, celý zápis', async ({ page }) => {
        await family(page, 'cs');
        const picker = await openBirthPicker(page);
        await expect(picker.locator('.source-picker-section')).toHaveText(['Naposledy použité', 'Z rodiny', 'Ostatní']);
        const kvido = picker.locator('.source-picker-row', { hasText: 'Velimír Ostrovid' });
        await expect(kvido.locator('.source-picker-cited')).toHaveText('u bratra Velimír Ostrovid');
        await expect(kvido.locator('.source-picker-tag')).toHaveText('zápis jiné osoby');
        await expect(kvido.locator('.source-picker-whole')).toHaveText('celý zápis');
    });
});

test('another person\'s record tag stays inside its text column on a phone (de, 390 and 360; 3.38.0 N6)', async ({ page }) => {
    for (const width of [390, 360]) {
        await family(page, 'de', width);
        const picker = await openBirthPicker(page);
        const tag = picker.locator('.source-picker-tag').first();
        await expect(tag).toHaveText('Eintrag einer anderen Person');
        const fit = await tag.evaluate((t) => {
            const col = t.closest('.source-picker-text')!;
            const r = t.getBoundingClientRect();
            const c = col.getBoundingClientRect();
            const page = t.closest('.source-picker-row')!.querySelector('.source-picker-actions');
            return { right: r.right - c.right, colOver: col.scrollWidth - col.clientWidth,
                gap: page ? page.getBoundingClientRect().left - r.right : 99 };
        });
        expect(fit.right).toBeLessThanOrEqual(0.5);
        expect(fit.colOver).toBeLessThanOrEqual(0);
        expect(fit.gap).toBeGreaterThanOrEqual(6);
        await page.keyboard.press('Escape');
    }
});

test.describe('Another page: the previous folio and image + 1 (spec 178 §6)', () => {
    test('folio shown, Image 49 with ×, the link follows Image; Save keeps what is there', async ({ page }) => {
        await family(page);
        const picker = await openBirthPicker(page);
        await picker.locator('.source-picker-row', { hasText: 'Velimír Ostrovid' }).getByRole('button', { name: 'Another page' }).click();
        const editor = page.locator('#source-editor-modal');
        await expect(editor.locator('#input-source-folio')).toBeFocused();
        await expect(editor.locator('#input-source-folio')).toHaveValue('');
        await expect(editor.locator('#source-folio-prev')).toHaveText('previous: fol. 45');
        await expect(editor.locator('#input-source-image')).toHaveValue('49');
        await expect(editor.locator('#source-image-prev')).toContainText('previous 48 + 1');
        await expect(editor.locator('#input-source-url')).toHaveValue('https://example.org/matrika/lindvik-n/49');
        await expect(editor.locator('#source-url-image')).toHaveText('image number in the address: 48 → 49');

        // ×: Image empty, the link without an image.
        await editor.getByRole('button', { name: 'Clear the prefilled value' }).click();
        await expect(editor.locator('#input-source-image')).toHaveValue('');
        await expect(editor.locator('#source-image-prev')).toBeHidden();
        await expect(editor.locator('#input-source-url')).toHaveValue('https://example.org/matrika/lindvik-n/');
        await expect(editor.locator('#source-url-image')).toBeHidden();

        // Typed: the link follows.
        await editor.locator('#input-source-image').fill('52');
        await expect(editor.locator('#input-source-url')).toHaveValue('https://example.org/matrika/lindvik-n/52');
        await expect(editor.locator('#source-url-image')).toHaveText('image number in the address: 48 → 52');
        // The link changed by hand: no longer followed.
        await editor.locator('#input-source-url').fill('https://example.org/jinde');
        await expect(editor.locator('#source-url-image')).toBeHidden();
        await editor.locator('#input-source-image').fill('53');
        await expect(editor.locator('#input-source-url')).toHaveValue('https://example.org/jinde');

        await editor.locator('#input-source-folio').fill('46');
        await editor.getByRole('button', { name: 'Save' }).click();
        await expect(editor).toBeHidden();
        const saved = await page.evaluate(() => {
            const id = window.Strom.DataManager.getPerson('v' as never)!.birthSourceIds![0];
            return window.Strom.DataManager.getData().sources![id];
        });
        expect(saved).toMatchObject({ folio: '46', image: '53', url: 'https://example.org/jinde', callNumber: 'Matrika N 1845–1860' });
    });

    test('a book without an image: Image empty without a note, the link as it is', async ({ page }) => {
        await family(page);
        await page.evaluate(() => window.Strom.DataManager.updateSource('s-velimir', { image: undefined, url: 'https://example.org/matrika/lindvik-n' } as never));
        const picker = await openBirthPicker(page);
        await picker.locator('.source-picker-row', { hasText: 'Velimír Ostrovid' }).getByRole('button', { name: 'Another page' }).click();
        const editor = page.locator('#source-editor-modal');
        await expect(editor.locator('#source-folio-prev')).toHaveText('previous: fol. 45');
        await expect(editor.locator('#input-source-image')).toHaveValue('');
        await expect(editor.locator('#source-image-prev')).toBeHidden();
        await expect(editor.locator('#input-source-url')).toHaveValue('https://example.org/matrika/lindvik-n');
        await expect(editor.locator('#source-url-image')).toBeHidden();
    });
});
