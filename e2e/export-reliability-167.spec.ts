import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'url';
import { openApp, card, chooseExportPrivacy } from './helpers.js';

/**
 * Export › HTML's "Fact reliability" (spec 167 §4): the checkbox stands after "Sources & citations" for the
 * HTML alone, on as Settings › Outputs say. On: the file's envelope carries `reliability` and the file shows
 * its marks whatever the reader's Settings say. Off: the data leave out what a mark is read from (the
 * research's statuses), values and citations stay, and no envelope key. The fictional Jilmovi family.
 */

async function seedJilmovi(page: Page, opts: { living?: boolean } = {}): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        josef: P('josef', 'Josef', 'Kedlubna', 'male', {
            birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-02-02', birthStatus: 'probable',
            partnerships: ['u1'], birthSourceIds: ['s1'],
        }),
        bozena: P('bozena', 'Božena', 'Kedlubnová-Bramborníková', 'female', {
            birthDate: '1881-07-30', birthPlace: 'Lipnovice', deathDate: '1950-01-12', partnerships: ['u1'],
            ...(opts.living ? { childIds: ['zaneta'] } : {}),
        }),
        // A living great-granddaughter with every mark a fact can have (finding 1 of the check of 167 U2).
        ...(opts.living ? {
            zaneta: P('zaneta', 'Žaneta', 'Kedlubnová', 'female', {
                birthDate: '1988-04-01', birthPlace: 'Lipnovice', parentIds: ['josef', 'bozena'],
                nameStatus: 'proven', birthStatus: 'proven', confirmed: { birth: { at: '2026-11-01', value: '1988-04-01' } },
            }),
        } : {}),
    };
    if (opts.living) (persons.josef as Record<string, unknown>).childIds = ['zaneta'];
    const partnerships = {
        u1: { id: 'u1', person1Id: 'josef', person2Id: 'bozena', childIds: opts.living ? ['zaneta'] : [], status: 'married', startDate: '1903-02-08', startPlace: 'Lipnovice', sourceIds: ['s2'], startStatus: 'proven' },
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

async function openHtmlExport(page: Page) {
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeApp());
    const pwd = page.locator('#export-password-modal');
    await expect(pwd).toBeVisible();
    return pwd;
}

/** The saved file's envelope (the embedded data script). */
function envelopeOf(html: string): { reliability?: unknown; data: { persons: Record<string, Record<string, unknown>>; partnerships: Record<string, Record<string, unknown>> } } {
    const head = '<script>window.STROM_EMBEDDED_DATA = ';
    const at = html.indexOf(head) + head.length;
    const json = html.slice(at, html.indexOf('</script>', at)).replace(/;\s*$/, '');
    return JSON.parse(json);
}

test.describe('Export › HTML: fact reliability (spec 167 §4)', () => {
    test('the checkbox is the HTML\'s; on: the envelope says so and the file shows its marks whatever the reader\'s Settings say', async ({ page }, testInfo) => {
        test.setTimeout(90_000);
        await openApp(page);
        await seedJilmovi(page);
        // JSON: no checkbox.
        await page.evaluate(() => { window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeJSON(); });
        await expect(page.locator('#export-password-modal')).toBeVisible();
        await expect(page.locator('#export-content-reliability-row')).toBeHidden();
        await page.keyboard.press('Escape');
        await expect(page.locator('#export-password-modal')).toBeHidden();

        const pwd = await openHtmlExport(page);
        const row = pwd.locator('#export-content-reliability-row');
        await expect(row).toBeVisible();
        await expect(row).toHaveText('Fact reliability');
        await expect(pwd.locator('#export-content-reliability')).toBeChecked();
        // After "Sources & citations".
        expect(await pwd.locator('.content-checks > label').evaluateAll(ls => ls.map(l => l.querySelector('input')!.id).slice(-2)))
            .toEqual(['export-content-sources', 'export-content-reliability']);
        // The presets do not count it: still the complete archive.
        await expect(pwd.locator('.content-preset[data-preset="complete"]')).toHaveClass(/active/);
        await chooseExportPrivacy(pwd, 'full');
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const out = testInfo.outputPath('jilmovi-on.html');
        await download.saveAs(out);
        const env = envelopeOf(readFileSync(out, 'utf8'));
        expect(env.reliability).toEqual({ researchTree: false });
        expect(env.data.persons.josef.birthStatus).toBe('probable');

        // The reader switched the person card's marks and the cards' off: the file shows them still.
        await page.addInitScript(() => {
            localStorage.setItem('strom-settings', JSON.stringify({ reliabilityCard: false }));
        });
        await page.goto(pathToFileURL(out).href);
        await expect(page.locator('body')).toHaveClass(/browse-mode/);
        await expect(card(page, 'Josef')).toBeVisible();
        expect(await page.evaluate(() => window.Strom.DataManager.fileReliability())).toEqual({ on: true, researchTree: false });
        await expect(card(page, 'Josef').locator(':scope > .card-status-mark')).toHaveCount(1);
        await page.evaluate(() => window.Strom.UI.showPersonPage('josef' as never));
        const w = page.locator('#person-page-modal');
        await expect(w).toBeVisible();
        await expect(w.locator('.pp-facts [data-fact="birth"]')).toHaveAttribute('data-fact-status', 'probable');
    });

    test('off: the file carries no status and no envelope key; values and citations stay', async ({ page }, testInfo) => {
        test.setTimeout(90_000);
        await openApp(page);
        await seedJilmovi(page);
        const pwd = await openHtmlExport(page);
        await pwd.locator('#export-content-reliability').uncheck();
        await expect(pwd.locator('.content-preset[data-preset="complete"]')).toHaveClass(/active/);
        await chooseExportPrivacy(pwd, 'full');
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const out = testInfo.outputPath('jilmovi-off.html');
        await download.saveAs(out);
        const env = envelopeOf(readFileSync(out, 'utf8'));
        expect(env.reliability).toBeUndefined();
        expect(env.data.persons.josef.birthStatus).toBeUndefined();
        expect(env.data.partnerships.u1.startStatus).toBeUndefined();
        expect(env.data.persons.josef).toMatchObject({ birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', birthSourceIds: ['s1'] });
        expect(env.data.partnerships.u1).toMatchObject({ startDate: '1903-02-08', sourceIds: ['s2'] });
    });

    test('a protected living person: no mark in the file\'s data nor on her card, whatever the protection (finding 1 of 167 U2)', async ({ page }, testInfo) => {
        test.setTimeout(90_000);
        await openApp(page);
        await seedJilmovi(page, { living: true });
        const pwd = await openHtmlExport(page);
        await expect(pwd.locator('#export-content-reliability')).toBeChecked();
        await chooseExportPrivacy(pwd, 'initials');
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const out = testInfo.outputPath('jilmovi-living.html');
        await download.saveAs(out);
        const env = envelopeOf(readFileSync(out, 'utf8'));
        expect(env.reliability).toEqual({ researchTree: false });
        const zaneta = env.data.persons.zaneta;
        expect(zaneta).toMatchObject({ firstName: 'Ž.', lastName: 'K.' });
        for (const f of ['nameStatus', 'birthStatus', 'confirmed', 'researchOrigins', 'researchVerify', 'importId', 'importedValues']) {
            expect(zaneta[f], f).toBeUndefined();
        }
        // The deceased keep theirs.
        expect(env.data.persons.josef.birthStatus).toBe('probable');
        await page.goto(pathToFileURL(out).href);
        await expect(page.locator('body')).toHaveClass(/browse-mode/);
        await expect(card(page, 'Ž.')).toBeVisible();
        await expect(card(page, 'Josef').locator(':scope > .card-status-mark')).toHaveCount(1);
        await expect(card(page, 'Ž.').locator('.card-status-mark')).toHaveCount(0);
    });

    test('the family pages\' window: the key on the introduction, as the person card\'s setting says (spec 167 §3)', async ({ page }) => {
        await openApp(page);
        await seedJilmovi(page);
        const open = async () => {
            await page.evaluate(() => window.Strom.UI.showTreeOverview(window.Strom.DataManager.getCurrentTreeId() as never));
            await page.locator('#tree-overview-modal .tov-pages').click();
            const win = page.locator('#person-page-modal');
            await expect(win.locator('.pp-body section.sp-page').first()).toBeVisible();
            return win;
        };
        let win = await open();
        await expect(win.locator('[id$="--co-znacky-znamenaji"]')).toBeVisible();
        await expect(win.locator('[id$="--co-znacky-znamenaji"] [data-fact-status="probable"]')).toHaveCount(1);
        // The key's heading and its lead (a person's own page in the window is the person page's window, spec 167 §2).
        await expect(win.locator('[id$="--co-znacky-znamenaji"] h2')).toHaveText('What the marks mean');
        await expect(win.locator('[id$="--co-znacky-znamenaji"] p.pp-marks')).toHaveText('A mark stands at the facts on the person pages. It says who stands behind the value.');
        await page.keyboard.press('Escape');
        await expect(win).toBeHidden();
        // The person card's marks off: none in the window.
        await page.evaluate(() => window.Strom.SettingsManager.setReliabilityCard(false));
        win = await open();
        await expect(win.locator('[id$="--co-znacky-znamenaji"]')).toHaveCount(0);
        await expect(win.locator('[data-fact-status]')).toHaveCount(0);
    });
});
