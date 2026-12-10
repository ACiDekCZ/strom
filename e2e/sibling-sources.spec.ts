import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * Spec 178 §7: "Same book for the siblings…" under the birth's source in the
 * person editor. The siblings without a birth source get a source of their own
 * (another page of the same book, the images one after another, the link with
 * the image) cited at their birth; one Undo takes it all back.
 */

async function family(page: Page, lang: 'en' | 'cs' = 'en'): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await page.evaluate(async (lang) => {
        const person = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
            ({ id, firstName, lastName, gender, isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });
        const kids = ['h', 'c', 'l', 'k'];
        await window.Strom.DataManager.importAsNewTree({
            persons: {
                f: person('f', 'Radhost', 'Ostrovid', 'male', { partnerships: ['u1'], childIds: kids }),
                m: person('m', 'Zdeslava', 'Ostrovidová', 'female', { partnerships: ['u1'], childIds: kids }),
                h: person('h', 'Hostivít', 'Ostrovid', 'male', { parentIds: ['f', 'm'], birthDate: '1855', birthSourceIds: ['s-h'] }),
                c: person('c', 'Ctislav', 'Ostrovid', 'male', { parentIds: ['f', 'm'], birthDate: '1851', birthSourceIds: ['s-c'] }),
                l: person('l', 'Hostimil', 'Ostrovid', 'male', { parentIds: ['f', 'm'], birthDate: '1857' }),
                k: person('k', 'Kazimíra', 'Ostrovidová', 'female', { parentIds: ['f', 'm'], birthDate: '1862' }),
            },
            partnerships: { u1: { id: 'u1', person1Id: 'f', person2Id: 'm', childIds: kids } },
            sources: {
                's-h': { id: 's-h', title: 'Narození – Hostivít Ostrovid, 1855', repository: 'Farní archiv Lindvik', callNumber: 'Matrika N 1845–1860',
                    folio: '46', image: '49', url: 'https://example.org/matrika/lindvik-n/49' },
                's-c': { id: 's-c', title: 'Narození – Ctislav Ostrovid, 1851', repository: 'Farní archiv Lindvik' },
            },
        } as never, 'Ostrovidové');
        if (lang === 'cs') window.Strom.UI.setLanguage('cs' as never);
    }, lang);
    await page.evaluate(() => window.Strom.UI.showEditPersonModal('h' as never));
}

const birthSources = (page: Page) => page.evaluate(() => {
    const d = window.Strom.DataManager.getData();
    return ['c', 'l', 'k'].map(id => (d.persons[id]?.birthSourceIds ?? []).map(s => {
        const src = d.sources![s];
        return { title: src.title, folio: src.folio, image: src.image, url: src.url, callNumber: src.callNumber, repository: src.repository, note: src.note };
    }));
});

test.describe('Same book for the siblings (spec 178 §7)', () => {
    test('two siblings get a birth source of their own; one Undo takes both back', async ({ page }) => {
        await family(page);
        const offer = page.locator('#birth-source-siblings');
        await expect(offer).toBeVisible();
        await expect(offer).toContainText('2 of 3 siblings without a birth source');
        await offer.getByRole('button', { name: 'Same book for the siblings…' }).click();

        const dialog = page.locator('#sibling-sources-modal');
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('#sibling-sources-book')).toHaveText('Matrika N 1845–1860 · Farní archiv Lindvik');
        const rows = dialog.locator('.sibling-sources-row');
        await expect(rows).toHaveCount(3);
        // By birth: Ctislav (cited already), Hostimil, Kazimíra.
        await expect(rows.nth(0)).toContainText('Ctislav Ostrovid');
        await expect(rows.nth(0)).toContainText('already has a birth source');
        await expect(rows.nth(0).locator('input[type="text"]')).toHaveCount(0);
        const lubor = dialog.getByRole('textbox', { name: 'Hostimil Ostrovid: image' });
        const kazimira = dialog.getByRole('textbox', { name: 'Kazimíra Ostrovidová: image' });
        await expect(lubor).toHaveValue('50');
        await expect(kazimira).toHaveValue('51');
        await expect(rows.nth(2).locator('.sibling-sources-image-note')).toHaveText('previous + 2');
        await expect(dialog.getByRole('textbox', { name: 'Hostimil Ostrovid: folio' })).toHaveAttribute('placeholder', 'after fol. 46');

        // Unticked: the next one takes its image.
        await rows.nth(1).getByRole('checkbox').uncheck();
        await expect(kazimira).toHaveValue('50');
        await expect(dialog.locator('#sibling-sources-add')).toHaveText('Add the source (1)');
        await rows.nth(1).getByRole('checkbox').check();
        await expect(kazimira).toHaveValue('51');

        await dialog.getByRole('textbox', { name: 'Hostimil Ostrovid: folio' }).fill('47');
        await dialog.getByRole('button', { name: 'Add sources (2)' }).click();
        await expect(dialog).toBeHidden();
        await expect(offer).toHaveText('Birth sources added for 2 siblings (Hostimil Ostrovid, Kazimíra Ostrovidová).');

        expect(await birthSources(page)).toEqual([
            [{ title: 'Narození – Ctislav Ostrovid, 1851', repository: 'Farní archiv Lindvik' }],
            [{ title: 'Birth – Hostimil Ostrovid, 1857', folio: '47', image: '50', url: 'https://example.org/matrika/lindvik-n/50',
                callNumber: 'Matrika N 1845–1860', repository: 'Farní archiv Lindvik' }],
            [{ title: 'Birth – Kazimíra Ostrovidová, 1862', image: '51', url: 'https://example.org/matrika/lindvik-n/51',
                callNumber: 'Matrika N 1845–1860', repository: 'Farní archiv Lindvik', note: 'add the page' }],
        ]);

        const pill = page.locator('body > .undo-toast.show');
        await expect(pill).toContainText('birth sources for 2 siblings');
        await pill.locator('.undo-toast-btn').click();
        expect(await birthSources(page)).toEqual([
            [{ title: 'Narození – Ctislav Ostrovid, 1851', repository: 'Farní archiv Lindvik' }], [], [],
        ]);
        expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().sources ?? {}).sort())).toEqual(['s-c', 's-h']);
        // The editor's row offers the book again.
        await expect(offer).toContainText('2 of 3 siblings without a birth source');
    });

    test('in Czech; no offer once every sibling has a birth source', async ({ page }) => {
        await family(page, 'cs');
        const offer = page.locator('#birth-source-siblings');
        await expect(offer).toContainText('2 z 3 sourozenců bez pramene narození');
        await offer.getByRole('button', { name: 'Stejná kniha i pro sourozence…' }).click();
        const dialog = page.locator('#sibling-sources-modal');
        await expect(dialog.locator('h2')).toHaveText('Stejná kniha pro sourozence');
        await expect(dialog.locator('.sibling-sources-row').nth(0)).toContainText('už má pramen narození');
        await expect(dialog.locator('.sibling-sources-image-note').first()).toHaveText('předchozí + 1');
        await dialog.getByRole('button', { name: 'Přidat prameny (2)' }).click();
        await expect(offer).toHaveText('Prameny narození přidány 2 sourozencům (Hostimil Ostrovid, Kazimíra Ostrovidová).');
        await expect(page.locator('body > .undo-toast.show')).toContainText('prameny narození pro 2 sourozence');
        // Drawn again (another citation, the editor opened anew): every sibling cited, no offer.
        await page.evaluate(() => window.Strom.UI.renderSiblingSourcesOffer());
        await expect(offer).toBeHidden();
    });
});
