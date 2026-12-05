import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, card } from './helpers.js';

/**
 * The facts' marks on the person page (spec 167 §2): in the window each fact carries the mark the
 * person card would show, a button with its status tip, and the setting of the person card switches
 * them off; "Save person page" has the row "Fact reliability" (on by the output default) and the file
 * carries inert marks with their key, or none. In German at 1440, 1024 and 390 nothing overflows.
 * The fictional Jilmovi family (Josef Kedlubna of Bělokamen čp. 16) in a tree without the origin
 * that has sources: a cited fact is "cited", the others "none".
 */

async function seedJilmovi(page: Page): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        josef: P('josef', 'Josef', 'Kedlubna', 'male', {
            birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-02-02', deathPlace: 'Bělokamen',
            partnerships: ['u1'], childIds: ['vaclav'], birthSourceIds: ['s1'],
            events: [
                { id: 'e_burial', type: 'burial', date: '1941-02-05', place: 'Lipnovice' },
                { id: 'e_job', type: 'occupation', date: '1905', note: 'Landwirt und Gemeindevorsteher von Lipnovice' },
            ],
        }),
        bozena: P('bozena', 'Božena', 'Kedlubnová-Bramborníková', 'female', {
            birthDate: '1881-07-30', birthPlace: 'Lipnovice an der Oberen Mühle', deathDate: '1950-01-12', deathPlace: 'Bělokamen čp. 16',
            partnerships: ['u1'], childIds: ['vaclav'], birthSourceIds: ['s1'],
        }),
        vaclav: P('vaclav', 'Václav', 'Kedlubna', 'male', { birthDate: '1904', deathDate: '1980', parentIds: ['josef', 'bozena'] }),
    };
    const partnerships = {
        u1: { id: 'u1', person1Id: 'josef', person2Id: 'bozena', childIds: ['vaclav'], status: 'married', startDate: '1903-02-08', startPlace: 'Lipnovice', sourceIds: ['s2'] },
    };
    const sources = {
        s1: { id: 's1', title: 'Matrika narozených Bělokamen 1870–1890' },
        s2: { id: 's2', title: 'Matrika oddaných Lipnovice 1890–1910' },
    };
    await page.evaluate(async ({ persons, partnerships, sources }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, sources } as never, 'Jilmovi');
        await window.Strom.TreeRenderer.setFocus('josef' as never);
    }, { persons, partnerships, sources });
    await expect(card(page, 'Josef')).toBeVisible();
}

const win = (page: Page) => page.locator('#person-page-modal');

async function openWindow(page: Page, id = 'josef'): Promise<void> {
    await page.evaluate((pid) => window.Strom.UI.showPersonPage(pid as never), id);
    await expect(win(page)).toBeVisible();
}

test.describe('the facts\' marks on the person page (spec 167 §2)', () => {
    test('the window: each fact\'s mark with its status tip; the person card\'s setting off: none', async ({ page }) => {
        await openApp(page);
        await seedJilmovi(page);
        await openWindow(page);
        const w = win(page);
        // Birth cited, the name / death / burial / occupation without a source; the wedding cited, in its family card.
        await expect(w.locator('.pp-name .fact-status-none')).toHaveCount(1);
        await expect(w.locator('.pp-facts [data-fact="birth"]')).toHaveAttribute('data-fact-status', 'cited');
        await expect(w.locator('.pp-facts [data-fact="death"]')).toHaveAttribute('data-fact-status', 'none');
        await expect(w.locator('[data-fact="marriage"]')).toHaveAttribute('data-fact-status', 'cited');
        // Each fact once on the page.
        const facts = await w.locator('.pp [data-fact-status]').evaluateAll(els => els
            .filter(e => !e.closest('.pp-sec--marks')).map(e => e.getAttribute('data-fact')));
        expect(new Set(facts).size).toBe(facts.length);
        // No origin row in a tree without the origin; the key is for print only.
        await expect(w.locator('.pp-origin')).toHaveCount(0);
        await expect(w.locator('#pp-sec-marks')).toBeHidden();
        // The status tip of the birth's mark.
        const pill = w.locator('.pp-facts button[data-fact="birth"]');
        await pill.click();
        const tip = page.locator('#status-tip');
        await expect(tip).toBeVisible();
        await expect(tip).toContainText('Matrika narozených Bělokamen');
        await pill.click();
        await expect(tip).toHaveCount(0);

        await page.keyboard.press('Escape');
        await expect(win(page)).toBeHidden();
        await page.evaluate(() => window.Strom.UI.toggleReliabilityCard(false));
        await openWindow(page);
        await expect(win(page).locator('.pp [data-fact-status]')).toHaveCount(0);
        await expect(win(page).locator('#pp-sec-marks')).toHaveCount(0);
    });

    test('Save person page: "Fact reliability" on by the output default, remembered for the tree; the file with the marks and their key, or none', async ({ page }) => {
        await openApp(page);
        await seedJilmovi(page);
        await openWindow(page);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const row = dlg.locator('[data-ppx-row="reliability"]');
        await expect(row).toContainText('Fact reliability');
        await expect(row.locator('input')).toBeChecked();
        let [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        let html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('data-fact-status="cited"');
        expect(html).toContain('fact-status--out');
        expect(html).toContain('id="pp-sec-marks"');
        expect(html).not.toMatch(/<button[^>]*data-fact-status/);

        // Off: remembered for the tree, a file without marks.
        await win(page).locator('.pp-save').click();
        await expect(row.locator('input')).toBeChecked();
        await row.locator('input').uncheck();
        [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        html = readFileSync(await download.path(), 'utf-8');
        expect(html).not.toContain('data-fact-status');
        expect(html).not.toContain('id="pp-sec-marks"');
        await win(page).locator('.pp-save').click();
        await expect(row.locator('input')).not.toBeChecked();
    });

    test('the output default off: the row starts off', async ({ page }) => {
        await openApp(page);
        await seedJilmovi(page);
        await page.evaluate(() => window.Strom.SettingsManager.setOutputReliability(false));
        await openWindow(page);
        await win(page).locator('.pp-save').click();
        await expect(page.locator('#person-page-export-modal [data-ppx-row="reliability"] input')).not.toBeChecked();
    });

    for (const width of [1440, 1024, 390]) {
        test(`German at ${width}: the header, the facts and the timeline do not overflow with the marks`, async ({ page }) => {
            await page.setViewportSize({ width, height: 900 });
            await openApp(page);
            await seedJilmovi(page);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            await openWindow(page, 'bozena');
            const w = win(page);
            await expect(w.locator('.pp-name .fact-status')).toHaveCount(1);
            // The timeline: each row's text (the app has no `.pp-tl`; the section's chart overflows by its last
            // axis label by ~4 px with or without marks, not a matter of this spec).
            const over = await w.locator('.pp-hero-main, .pp-facts dd, .pp-t').evaluateAll(els => els
                .filter(e => e.scrollWidth > e.clientWidth + 1)
                .map(e => `${e.className}: ${e.scrollWidth} > ${e.clientWidth}`));
            expect(over).toEqual([]);
            for (const pill of await w.locator('.pp .fact-status').all()) {
                const box = await pill.boundingBox();
                const host = await w.locator('.pp').boundingBox();
                if (!box || !host) continue;
                expect(box.x + box.width).toBeLessThanOrEqual(host.x + host.width + 1);
            }
        });
    }
});
