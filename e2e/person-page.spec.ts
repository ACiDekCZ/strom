import { test, expect, Page, Locator } from '@playwright/test';
import { readFileSync } from 'fs';
import { openApp, card } from './helpers.js';
import { fakeBridge, fakeHistory, historyGed, openResearch, poll, HISTORY_FEATURES } from './research-bridge.js';

/**
 * The person page (spec 025): the window from the person menu's header and
 * the phone's sheet, its folds, switches and navigation, Escape, Edit only
 * where editing is possible, and "Save as HTML" — a file that opens offline,
 * readable without JavaScript, the privacy of the living applied.
 * Fictional family (Jan Fisek of Capkov).
 */

/** A 1×1 JPEG. */
const IMG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==';

async function seedFisek(page: Page, s1: Record<string, unknown> = {}): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        jan: P('jan', 'Jan', 'Fisek', 'male', {
            birthDate: '1860-03-12', birthPlace: 'Capkov', deathDate: '1910-11-02', deathPlace: 'Capkov',
            parentIds: ['otec', 'matka'], childIds: ['petr', 'rosa'], partnerships: ['u1'], birthSourceIds: ['s1'],
            notes: 'A farmer of house number 12.',
            events: [{ id: 'e1', type: 'baptism', date: '1860-03-13', place: 'Capkov', sourceIds: ['s1'] }],
        }),
        otec: P('otec', 'Vaclav', 'Fisek', 'male', { birthDate: '1830', deathDate: '1890', childIds: ['jan', 'karel'], partnerships: ['u0'] }),
        matka: P('matka', 'Anna', 'Nova', 'female', { birthDate: '1835', deathDate: '1895', childIds: ['jan', 'karel'], partnerships: ['u0'] }),
        karel: P('karel', 'Karel', 'Fisek', 'male', {
            birthDate: '1862', deathDate: '1930', parentIds: ['otec', 'matka'],
            story: { status: 'draft', title: 'The brother who stayed', text: 'Karel kept the farm in Capkov.' },
        }),
        marie: P('marie', 'Marie', 'Dvorakova', 'female', { birthDate: '1865', deathDate: '1930', partnerships: ['u1'], childIds: ['petr', 'rosa'] }),
        petr: P('petr', 'Petr', 'Fisek', 'male', { birthDate: '1890-01-01', deathDate: '1892-05-05', parentIds: ['jan', 'marie'] }),
        rosa: P('rosa', 'Rosa', 'Fiskova', 'female', {
            birthDate: '1893', deathDate: '1970', parentIds: ['jan', 'marie'], childIds: ['eva'], partnerships: ['u2'], deathSourceIds: ['s1'],
        }),
        tomas: P('tomas', 'Tomas', 'Maly', 'male', { birthDate: '1890', deathDate: '1960', partnerships: ['u2'], childIds: ['eva'] }),
        eva: P('eva', 'Evelina', 'Mala', 'female', { birthDate: '1955-04-04', birthPlace: 'Lhota', parentIds: ['tomas', 'rosa'] }),
    };
    const partnerships = {
        u0: { id: 'u0', person1Id: 'otec', person2Id: 'matka', childIds: ['jan', 'karel'], status: 'married' },
        u1: { id: 'u1', person1Id: 'jan', person2Id: 'marie', childIds: ['petr', 'rosa'], status: 'married', startDate: '1888-02-02', startPlace: 'Capkov' },
        u2: { id: 'u2', person1Id: 'tomas', person2Id: 'rosa', childIds: ['eva'], status: 'married', startDate: '1950' },
    };
    const sources = {
        s1: {
            id: 's1', title: 'Birth register Capkov 1850-1870', repository: 'Capkov archive',
            excerpts: [{ id: 'x1', dataUrl: IMG, width: 1, height: 1, sizeBytes: 100 }],
            ...s1,
        },
    };
    await page.evaluate(async ({ persons, partnerships, sources }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, sources } as never, 'Fisek');
        await window.Strom.TreeRenderer.setFocus('jan' as never);
    }, { persons, partnerships, sources });
    await expect(card(page, 'Jan')).toBeVisible();
}

const win = (page: Page) => page.locator('#person-page-modal');

/** Windows under Full details (spec 151 §5, §6: they follow the protection) – for tests that look at the living's details. */
async function fullDataWindows(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.SettingsManager.setOutputPrivacy('full'));
}

/** The window's protection of the living from its bar (spec 151 §6): the popover's block, then closed. */
async function windowPrivacy(page: Page, mode: 'full' | 'initials' | 'minimal' | 'anonymous'): Promise<void> {
    await win(page).locator('.pp-head .pv-compact').click();
    await page.locator('.pv-pop input[name="pv-pop"][value="' + mode + '"]').check();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pv-pop')).toHaveCount(0);
}

async function openPageFromMenu(page: Page, name = 'Jan'): Promise<void> {
    await card(page, name).click();
    await page.locator('.context-menu .context-menu-header--page').click();
    await expect(win(page)).toBeVisible();
}

/** The fan's sectors under its visible zoom buttons (a grid of points over each, the gap around them too). */
function underButtons(fan: Locator): Promise<string[]> {
    return fan.evaluate((el) => {
        const hits = new Set<string>();
        for (const btn of el.querySelectorAll<HTMLElement>('.pp-anc-zoom, .pp-anc-zbtn')) {
            const r = btn.getBoundingClientRect();
            if (!r.width || getComputedStyle(btn).display === 'none') continue;
            for (let i = 0; i <= 12; i++) {
                for (let j = 0; j <= 6; j++) {
                    const x = r.left - 4 + (r.width + 8) * i / 12, y = r.top - 4 + (r.height + 8) * j / 6;
                    for (const hit of document.elementsFromPoint(x, y)) {
                        const s = hit.closest('.fan-sector');
                        if (s && el.contains(s)) hits.add(s.getAttribute('data-fan-key') ?? '?');
                    }
                }
            }
        }
        return [...hits];
    });
}

test.describe('desktop', () => {
    test.use({ viewport: { width: 1280, height: 720 } });

    test('the menu header opens the window; folds and switches; Escape closes it, focus back on the card', { tag: '@smoke' }, async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await card(page, 'Jan').click();
        const header = page.locator('.context-menu .context-menu-header--page');
        await expect(header).toHaveAttribute('aria-label', 'Person page: Jan Fisek');
        await expect(header.locator('.cmh-page')).toHaveText('Person page ›');
        await header.click();

        const w = win(page);
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await expect(w.locator('.pp-sub')).toHaveText('Jan Fisek · 1860–1910');
        await expect(w.locator('.pp-body')).toBeFocused();
        // The family tree: the partner's card with the marriage year over the line; the rail is for phones.
        await expect(w.locator('.pp-ft [data-pp-person="marie"] .pp-ft-name')).toHaveText('Marie Dvorakova');
        await expect(w.locator('.pp-ft .pp-ft-lab').first()).toHaveText('⚭ 1888');
        await expect(w.locator('.pp-rail')).toBeHidden();
        // Four sections or more: the contents beside the page.
        await expect(w.locator('.pp-toc .pp-toc-link')).not.toHaveCount(0);

        // Sources: folded; the button opens and closes the region.
        const disc = w.locator('[data-pp-toggle="sources"]');
        const region = w.locator('#pp-sources-body');
        await expect(disc).toHaveAttribute('aria-expanded', 'false');
        await expect(region).toBeHidden();
        await disc.click();
        await expect(disc).toHaveAttribute('aria-expanded', 'true');
        await expect(region).toBeVisible();
        await disc.click();
        await expect(region).toBeHidden();

        // Children's events: on by default; off hides the children's rows.
        const sw = w.locator('[data-pp-switch="childEvents"]');
        await expect(sw).toHaveAttribute('aria-checked', 'true');
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        await expect(w.locator('article.pp')).toHaveClass(/pp-no-kids/);
        // No research: no History switch.
        await expect(w.locator('[data-pp-switch="history"]')).toHaveCount(0);

        await page.keyboard.press('Escape');
        await expect(w).toHaveCount(0);
        await expect(card(page, 'Jan')).toBeFocused();
    });

    test('a relative opens in the same window; back restores scroll, folds and switches', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        const w = win(page);
        await w.locator('[data-pp-toggle="sources"]').click();
        await w.locator('[data-pp-switch="childEvents"]').click();
        const top = await w.locator('.pp-body').evaluate((el) => { el.scrollTop = 220; return el.scrollTop; });
        expect(top).toBeGreaterThan(0);
        // Clicked in place (a pointer click would scroll the link into view first).
        await w.locator('[data-pp-person="karel"]').first().evaluate((el) => (el as HTMLElement).click());
        await expect(w.locator('h1')).toContainText('Karel Fisek');
        const back = w.locator('.pp-back');
        await expect(back).toBeVisible();
        await expect(back).toHaveAttribute('aria-label', 'Back to Jan Fisek');
        await expect(w.locator('[data-pp-switch="childEvents"]')).toHaveCount(0);

        await back.click();
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await expect(back).toBeHidden();
        await expect(w.locator('[data-pp-toggle="sources"]')).toHaveAttribute('aria-expanded', 'true');
        await expect(w.locator('[data-pp-switch="childEvents"]')).toHaveAttribute('aria-checked', 'false');
        await expect(w.locator('article.pp')).toHaveClass(/pp-no-kids/);
        expect(await w.locator('.pp-body').evaluate((el) => el.scrollTop)).toBe(top);

        // Alt+← goes back too.
        await w.locator('[data-pp-person="karel"]').first().evaluate((el) => (el as HTMLElement).click());
        await expect(w.locator('h1')).toContainText('Karel Fisek');
        await page.keyboard.press('Alt+ArrowLeft');
        await expect(w.locator('h1')).toContainText('Jan Fisek');
    });

    test('⋯ offers Edit and Focus; a read-only view and a locked person have no Edit', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        const w = win(page);
        await w.locator('.pp-more').click();
        // The person's family on top (spec 164 §8): selected in the view the page came from.
        await expect(w.locator('.pp-menu-item:visible')).toHaveText([/^Family\s*selects the family in the view the page came from\s*\d+$/, 'Edit person', 'Focus in tree', 'Give a family tree…']);
        await w.locator('[data-pp-menu="edit"]').click();
        const editor = page.locator('#person-modal');
        await expect(editor).toBeVisible();
        await editor.locator('#input-notes').fill('Farmer and mayor.');
        await editor.locator('#btn-save').click();
        await expect(editor).toBeHidden();
        // The page redraws with the edit.
        await expect(w.locator('#pp-sec-notes')).toContainText('Farmer and mayor.');
        await page.keyboard.press('Escape');
        await expect(w).toHaveCount(0);

        // A locked person: no Edit; Give a family tree… stays (it does not change the person).
        await page.evaluate(() => window.Strom.UI.runPersonMenuAction('jan' as never, 'toggle-lock'));
        await openPageFromMenu(page);
        await w.locator('.pp-more').click();
        await expect(w.locator('.pp-menu-item:visible')).toHaveText([/^Family/, 'Focus in tree', 'Give a family tree…']);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(w).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.runPersonMenuAction('jan' as never, 'toggle-lock'));

        // A read-only view: the header is still offered, Edit is not.
        await page.evaluate(() => { window.Strom.DataManager.isReadOnly = () => true; });
        await openPageFromMenu(page);
        await w.locator('.pp-more').click();
        // Selecting the family changes no data: offered in a read-only view too.
        await expect(w.locator('.pp-menu-item:visible')).toHaveText([/^Family/, 'Focus in tree']);
        // Focus in tree closes the window.
        await w.locator('[data-pp-menu="focus"]').click();
        await expect(w).toHaveCount(0);
    });

    test('Save as HTML: the dialog, a file that opens offline and reads without JavaScript', { tag: '@smoke' }, async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('#ppx-file')).toHaveText('jan-fisek-1860-1910.html');
        // The groups the page has, with counts; the living granddaughter (in the family tree's
        // grandchildren row) makes the privacy choice appear.
        await expect(dlg.locator('[data-ppx-media="images"]')).toBeChecked();
        await expect(dlg.locator('[data-ppx-group="sources"]')).toBeChecked();
        await expect(dlg.locator('[data-ppx-group="history"]')).toHaveCount(0);
        await expect(dlg.locator('input[name="ppx-privacy"]')).toHaveCount(5);
        await expect(dlg.locator('.ppx-note', { hasText: 'Applies to living people only' })).toContainText('Evelina Mala');
        await expect(dlg.locator('#ppx-size-mb')).toContainText('MB');
        // Desktop: no Share.
        await expect(dlg.locator('[data-ppx="share"]')).toHaveCount(0);

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            dlg.locator('[data-ppx="save"]').click(),
        ]);
        expect(download.suggestedFilename()).toBe('jan-fisek-1860-1910.html');
        await expect(dlg).toHaveCount(0);
        await expect(page.locator('.toast')).toContainText('Saved: jan-fisek-1860-1910.html');
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).not.toMatch(/<link\b|<script\s+src|https?:\/\/[^"'\s]*\.(js|css|woff2?)/i);

        // Offline: every request is refused, and none is even attempted.
        const offline = await browser.newContext();
        const requests: string[] = [];
        await offline.route('**/*', (route) => { requests.push(route.request().url()); return route.abort(); });
        const filePage = await offline.newPage();
        filePage.on('request', (r) => { if (!r.url().startsWith('data:')) requests.push(r.url()); });
        await filePage.setContent(html, { waitUntil: 'load' });
        await expect(filePage.locator('h1')).toContainText('Jan Fisek');
        await expect(filePage.locator('#pp-sec-timeline')).toBeVisible();
        await expect(filePage).toHaveTitle('Jan Fisek (1860–1910)');
        expect(requests).toEqual([]);
        await offline.close();

        // Without JavaScript: readable, the folds are <details>.
        const noJs = await browser.newContext({ javaScriptEnabled: false });
        const plain = await noJs.newPage();
        await plain.setContent(html, { waitUntil: 'load' });
        await expect(plain.locator('h1')).toContainText('Jan Fisek');
        await expect(plain.locator('#pp-sec-timeline')).toBeVisible();
        expect(await plain.locator('details').count()).toBeGreaterThan(0);
        await expect(plain.locator('.pp-toggle')).toBeHidden();
        await noJs.close();

        // The choice is remembered for the tree: images off, saved, offered off again.
        await win(page).locator('.pp-save').click();
        await dlg.locator('[data-ppx-media="images"]').uncheck();
        const [second] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const noImages = readFileSync(await second.path(), 'utf-8');
        expect(noImages).not.toContain('data:image/jpeg');
        expect(noImages).not.toContain('id="obr-1"');
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('[data-ppx-media="images"]')).not.toBeChecked();
    });

    test('Save as HTML: the contents "On this page" in the file, first option and on; a column on a computer, a closed fold on a phone, anchors without JavaScript, none in print', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const first = dlg.locator('.ppx-checks').first().locator('.ppx-check').first();
        await expect(first).toContainText('Page contents (On this page)');
        await expect(first.locator('[data-ppx-toc]')).toBeChecked();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');

        const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
        const file = await noJs.newPage();
        await file.setContent(html, { waitUntil: 'load' });
        const nav = file.locator('nav.pp-toc');
        await expect(nav).toBeVisible();
        await expect(file.locator('details.pp-toc-m')).toBeHidden();
        expect(await nav.evaluate(e => getComputedStyle(e).position)).toBe('sticky');
        await expect(nav.locator('a')).not.toHaveCount(0);
        expect(await nav.innerText()).not.toContain('Fisek');
        await nav.locator('a[href="#pp-sec-timeline"]').click();
        await expect(file.locator('#pp-sec-timeline')).toBeInViewport();
        // A phone: the fold under the header, closed; it opens and leads to the section.
        await file.setViewportSize({ width: 390, height: 800 });
        await expect(nav).toBeHidden();
        const fold = file.locator('details.pp-toc-m');
        await expect(fold).toBeVisible();
        expect(await fold.evaluate(e => (e as HTMLDetailsElement).open)).toBe(false);
        expect((await fold.locator('summary').boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await fold.locator('summary').click();
        const link = fold.locator('a[href="#pp-sec-family"]');
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(36);
        await link.click();
        await expect(file.locator('#pp-sec-family')).toBeInViewport();
        // Print: none.
        await file.emulateMedia({ media: 'print' });
        await expect(fold).toBeHidden();
        await file.setViewportSize({ width: 1280, height: 800 });
        await expect(nav).toBeHidden();
        await noJs.close();

        // Off: the file has no contents, and the choice is remembered.
        await win(page).locator('.pp-save').click();
        await dlg.locator('[data-ppx-toc]').uncheck();
        const [second] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const off = readFileSync(await second.path(), 'utf-8');
        expect(off).not.toContain('<nav class="pp-toc"');
        expect(off).not.toContain('<details class="pp-toc-m">');
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('[data-ppx-toc]')).not.toBeChecked();
    });

    test('privacy: offered with a living relative only, initials by default; only the living lose name, dates and sources', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('rosa' as never));
        const w = win(page);
        await expect(w.locator('h1')).toContainText('Rosa Fiskova');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg.locator('input[name="ppx-privacy"]')).toHaveCount(5);
        // Nothing remembered yet: initials + birth year (K2.4).
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
        await expect(dlg.locator('.ppx-note', { hasText: 'Applies to living people only' })).toContainText('Evelina Mala');
        // The choice and the names it covers lead (after the file name): in view at the dialog's first height (1280 × 720),
        // not under the scroll area's fade.
        const inView = await dlg.evaluate((el) => {
            const body = el.querySelector('.modal-content')!.getBoundingClientRect();
            const note = el.querySelector('.ppx-who')!.getBoundingClientRect();
            return note.top >= body.top && note.bottom <= body.bottom - 24;
        });
        expect(inView).toBe(true);
        // Sources and excerpts stay on: only the living lose them; the block's sentence says the deceased keep them
        // (K2.7, spec 151 §6) and no note under the groups repeats it.
        await expect(dlg.locator('.ppx-pv .pv-desc')).toContainText('deceased');
        await expect(dlg.locator('#ppx-drops')).toHaveCount(0);
        await expect(dlg.locator('[data-ppx-group="sources"]')).toBeEnabled();
        await expect(dlg.locator('[data-ppx-media="images"]')).toBeChecked();
        // Remembered nothing: the Settings' default, said so.
        await expect(dlg.locator('.ppx-pv .pv-origin')).toBeVisible();
        const desc = await dlg.locator('.ppx-pv .pv-desc').textContent();
        await dlg.locator('input[name="ppx-privacy"][value="full"]').check();
        await expect(dlg.locator('.ppx-pv .pv-desc')).not.toHaveText(desc ?? '');
        await expect(dlg.locator('.ppx-pv .pv-origin')).toHaveCount(0);
        await dlg.locator('input[name="ppx-privacy"][value="initials"]').check();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('Rosa');
        expect(html).not.toContain('Evelina');
        expect(html).not.toContain('Mala');
        expect(html).not.toContain('1955-04-04');
        expect(html).not.toContain('Lhota');
        // Rosa died: her death record and its excerpt stay in the file.
        expect(html).toContain('Birth register Capkov 1850-1870');
        expect(html).toContain('<figure class="pp-fig"');
        // The family tree is the one place a living person shows: initials and the birth year, dashed.
        expect(html).toContain('<span class="pp-ft-name" title="E. M.">E. M.</span><span class="pp-ft-years">* 1955</span>');
        expect(html).not.toMatch(/04\.? ?(April|dubna)|4 April 1955/);

        // A remembered choice wins over the default, full data too.
        await w.locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
        await dlg.locator('input[name="ppx-privacy"][value="full"]').check();
        await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        await w.locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="full"]')).toBeChecked();
    });

    test('privacy memory: a page without living people remembers no mode; a stricter Settings wins over an old unchosen Initials (spec 151 N11)', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.SettingsManager.setOutputPrivacy('anonymous'));
        const memory = () => page.evaluate(() => window.Strom.TreeManager.getPersonPageExport(window.Strom.DataManager.getCurrentTreeId()!));
        const dlg = page.locator('#person-page-export-modal');
        // Vaclav's page has no living person: no choice offered, none remembered by saving it.
        await page.evaluate(() => window.Strom.UI.showPersonPage('otec' as never));
        await win(page).locator('.pp-save').click();
        await expect(dlg).toBeVisible();
        await expect(dlg.locator('input[name="ppx-privacy"]')).toHaveCount(0);
        await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        await expect.poll(memory).toBeTruthy();
        expect((await memory())?.privacy).toBeUndefined();
        // Rosa's page (Evelina living): the stricter Settings, not an Initials nobody chose.
        await page.evaluate(() => window.Strom.UI.showPersonPage('rosa' as never));
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="anonymous"]')).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(dlg).toHaveCount(0);
        // An entry of 3.35 (Initials written by a page without living people, not marked as chosen): Settings still win.
        await page.evaluate(() => window.Strom.TreeManager.setPersonPageExport(window.Strom.DataManager.getCurrentTreeId()!, {
            groups: { history: true, childEvents: true, excerpts: true, materials: true, pdf: true, sources: true, research: true }, privacy: 'initials',
        }));
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="anonymous"]')).toBeChecked();
        await expect(dlg.locator('.ppx-pv .pv-origin')).toBeVisible();
        // Initials chosen by hand with a living person on the page: remembered, and they win next time.
        await dlg.locator('input[name="ppx-privacy"][value="initials"]').check();
        await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        expect(await memory()).toMatchObject({ privacy: 'initials', privacyChosen: true });
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
    });

    test('a story in draft is on the page, marked as a draft, and in the file as the story', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karel' as never));
        const story = win(page).locator('#pp-sec-story');
        await expect(story).toContainText('Karel kept the farm in Capkov.');
        await expect(story.locator('.pp-draft-tag')).toHaveText('Draft');
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('Karel kept the farm in Capkov.');
        // The file prints a draft as the story, untagged (spec 145 T8, Milan 28. 11.).
        expect(html).not.toContain('<span class="pp-draft-tag">');
    });

    test('a couple’s story is told on the person page and in the file, with its own heading (a draft marked in the app only)', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => {
            window.Strom.DataManager.getPartnership('u1' as never)!.story = { status: 'draft', text: 'Jan and Marie ran the farm at number 12.' } as never;
        });
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        const couple = w.locator('#pp-sec-story .pp-couple-story');
        await expect(couple.locator('h3')).toHaveText('Jan Fisek and Marie Dvorakova Draft');
        await expect(couple).toContainText('Jan and Marie ran the farm at number 12.');
        // Jan has no story of his own: the couple's story alone makes the section and its item in the contents.
        await expect(w.locator('.pp-toc-link[data-pp-toc="pp-sec-story"]')).toHaveText('Story');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('Jan and Marie ran the farm at number 12.');
        expect(html).toContain('<h3 class="pp-ch-title">Jan Fisek and Marie Dvorakova</h3>');
        expect(html).not.toContain('<span class="pp-draft-tag">');
    });

    test('the contents list the story and mark the last section at the end; years end at one edge; folded sources keep their header', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.DataManager.updatePerson('jan' as never, {
            story: { status: 'draft', title: 'The farmer', text: 'Jan farmed house number 12.' },
        } as never));
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        await expect(w.locator('#pp-sec-story')).toContainText('Jan farmed house number 12.');
        const links = w.locator('.pp-toc-link');
        await expect(w.locator('.pp-toc-link[data-pp-toc="pp-sec-story"]')).toHaveText('Story');
        // Scrolled to the end: the last section, however short; back at the top: the first.
        const body = w.locator('.pp-body');
        await body.evaluate((el) => { el.scrollTop = el.scrollHeight; });
        await expect(links.last()).toHaveAttribute('aria-current', 'true');
        await expect(w.locator('.pp-toc-link[aria-current="true"]')).toHaveCount(1);
        await body.evaluate((el) => { el.scrollTop = 0; });
        await expect(links.first()).toHaveAttribute('aria-current', 'true');

        // Every year of the timeline (own and the children's) ends at the same edge by the marker.
        const yearEdges = (root: Page | ReturnType<typeof win>) => root.locator('.pp-row .pp-y').evaluateAll((els) => els.map((el) => {
            const r = document.createRange();
            r.selectNodeContents(el);
            return Math.round(r.getBoundingClientRect().right);
        }));
        const sw = w.locator('[data-pp-switch="childEvents"]');
        if (await sw.getAttribute('aria-checked') !== 'true') await sw.click();
        await expect(w.locator('.pp-row--kid').first()).toBeVisible();
        expect(new Set(await yearEdges(w)).size).toBe(1);

        // Folded sources: the heading on one row with its state, the peek below it in plain text.
        const foldedSources = async (root: Page | ReturnType<typeof win>) => {
            const h = (await root.locator('#pp-sec-sources .pp-fold-h').boundingBox())!;
            const state = (await root.locator('#pp-sec-sources .pp-fold-h .pp-fold-state').boundingBox())!;
            const peek = (await root.locator('#pp-sec-sources .pp-peek').boundingBox())!;
            expect(h.height).toBeLessThan(60);
            expect(state.y).toBeLessThan(h.y + h.height);
            expect(peek.y).toBeGreaterThanOrEqual(h.y + h.height - 1);
            expect(await root.locator('#pp-sec-sources .pp-peek').evaluate((el) => getComputedStyle(el).fontWeight)).toBe('400');
        };
        await foldedSources(w);

        // The same in the saved file.
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const filePage = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage();
        await filePage.setContent(readFileSync(await download.path(), 'utf-8'), { waitUntil: 'load' });
        await expect(filePage.locator('.pp-row--kid').first()).toBeVisible();
        expect(new Set(await yearEdges(filePage)).size).toBe(1);
        await foldedSources(filePage);
        await filePage.context().close();
    });

    test('a page without living people keeps the remembered privacy for the next page', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        const dlg = page.locator('#person-page-export-modal');
        // Karel's page has nobody living: no choice, and saving it does not turn the default into full data.
        await page.evaluate(() => window.Strom.UI.showPersonPage('karel' as never));
        await expect(win(page).locator('h1')).toContainText('Karel Fisek');
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"]')).toHaveCount(0);
        await expect(dlg.locator('.ppx-pv .pv-none')).toBeVisible();
        await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        await page.evaluate(() => window.Strom.UI.showPersonPage('rosa' as never));
        await expect(win(page).locator('h1')).toContainText('Rosa Fiskova');
        await win(page).locator('.pp-save').click();
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
    });

    test('person page 2: the summary, the open question, the people around, the gallery zooming in place', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => {
            const jan = window.Strom.DataManager.getPerson('jan' as never)!;
            jan.question = 'Where did his father come from?';
            jan.events = [{ id: 'e1', type: 'baptism', date: '1860-03-13', place: 'Capkov', sourceIds: ['s1'], participants: [
                { id: 'g1', role: 'godparent', name: 'Josef Kmotr' },
                { id: 'g2', role: 'godparent', name: 'Anna Kmotrova' },
            ] }] as never;
        });
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        // In brief: three cells in a row under the header.
        const cells = w.locator('.pp-sum .pp-sum-cell');
        await expect(cells).toHaveCount(3);
        await expect(cells.nth(0)).toHaveText('50 yearsage at death');
        await expect(w.locator('.pp-sum')).toContainText('2 children');
        const boxes = await cells.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
        expect(new Set(boxes).size).toBe(1);
        // The question after the story's place, before the timeline.
        await expect(w.locator('#pp-sec-question .pp-question-text')).toHaveText('Where did his father come from?');
        // People around: the two godparents, the role in the group's heading, the names apart by " · ".
        await expect(w.locator('#pp-sec-people dt')).toHaveText(['Godparents at baptism 1860']);
        await expect(w.locator('#pp-sec-people li')).toHaveCount(2);
        await expect(w.locator('#pp-sec-people dd')).toHaveText('Josef Kmotr · Anna Kmotrova');
        // The gallery: the excerpt, zoomed in the window's own layer.
        const gal = w.locator('#pp-sec-materials');
        await expect(gal.locator('.pp-gal-item')).toHaveCount(1);
        await gal.locator('.pp-gal-thumb').click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        await page.keyboard.press('Escape');
        await expect(page.locator('#attachment-overlay')).not.toHaveClass(/active/);
        await expect(w).toBeVisible();
    });

    test('Save as HTML: images and PDF checkboxes with the size; the file opens an image in its light box and closes it', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        const pdf = `data:application/pdf;base64,${Buffer.from('%PDF-1.4\n1 0 obj<</Type /Page>>endobj\n%%EOF').toString('base64')}`;
        await page.evaluate((pdf) => {
            // Jan's only file (data v24: a record of the tree's media with his place).
            const media = (window.Strom.DataManager.getData().media ??= {});
            media.a1 = { id: 'a1', name: 'contract-1902.pdf', mimeType: 'application/pdf', dataUrl: pdf, sizeBytes: 60, places: [{ personId: 'jan' as never }] };
        }, pdf);
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        await expect(w.locator('#pp-sec-materials .pp-pdf-name')).toHaveText('contract-1902.pdf');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        // On by default (Milan, 30 Oct), with the size and the note on shrinking.
        await expect(dlg.locator('[data-ppx-media="images"]')).toBeChecked();
        await expect(dlg.locator('[data-ppx-media="pdf"]')).toBeChecked();
        await expect(dlg.locator('[data-ppx-row="images"]')).toContainText('Attach images (1)');
        await expect(dlg.locator('[data-ppx-row="pdf"]')).toContainText('Attach PDF documents (1)');
        await expect(dlg.locator('.ppx-shrink')).toBeVisible();
        await expect(dlg.locator('#ppx-size-mb')).toContainText('1 image');
        await expect(dlg.locator('#ppx-size-large')).toBeHidden();
        await dlg.locator('[data-ppx-media="images"]').uncheck();
        await expect(dlg.locator('#ppx-size-mb')).toContainText('0 images');
        await dlg.locator('[data-ppx-media="images"]').check();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        // The image once, the PDF as a download.
        expect(html.split('data:image/jpeg').length - 1).toBe(1);
        expect(html).toContain('download="contract-1902.pdf"');

        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        const box = filePage.locator('#obr-1');
        await expect(box).toBeHidden();
        await filePage.locator('#pp-sec-materials .pp-gal-thumb').click();
        await expect(box).toBeVisible();
        await expect(box.locator('.pp-lb-count')).toHaveText('1 / 1');
        await filePage.keyboard.press('Escape');
        await expect(box).toBeHidden();
        await filePage.locator('#pp-sec-materials .pp-gal-thumb').click();
        await expect(box).toBeVisible();
        await box.locator('.pp-lb-close').click();
        await expect(box).toBeHidden();
        // The file's tree cards are plain text.
        await expect(filePage.locator('.pp-ft .pp-ft-card--partner')).toHaveText('Marie Dvorakova1865–1930');
        expect(await filePage.locator('.pp-ft button, .pp-ft a').count()).toBe(0);
        await ctx.close();
    });

    test('a protected file: the living child is "E. M. · * 1955" with a dashed border, the name nowhere', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('rosa' as never));
        const w = win(page);
        // The window follows the protection too (spec 151 §6): nothing remembered, the Settings' default (initials).
        const evaName = w.locator('.pp-ft [data-pp-person="eva"] .pp-ft-name, .pp-ft .pp-ft-card--living .pp-ft-name');
        await expect(evaName.first()).toHaveText('E. M.');
        // Full data in the bar: the living child is named in the window – for the window only.
        await windowPrivacy(page, 'full');
        await expect(w.locator('.pp-ft [data-pp-person="eva"] .pp-ft-name')).toHaveText('Evelina Mala');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        for (const word of ['Evelina', 'Mala', 'Lhota', '1955-04-04']) expect(html).not.toContain(word);
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        const living = filePage.locator('.pp-ft .pp-ft-card--living');
        await expect(living).toHaveText('E. M.* 1955');
        expect(await living.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe('dashed');
        await ctx.close();
    });

    test('Print prints the page: the window shows in print with the person, the tree and its toolbar stay out', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        const w = win(page);
        await page.evaluate(() => { window.print = () => {}; });
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        const shown = await w.evaluate((el) => ({
            display: getComputedStyle(el).display,
            height: el.getBoundingClientRect().height,
            text: (el as HTMLElement).innerText,
        }));
        expect(shown.display).not.toBe('none');
        expect(shown.height).toBeGreaterThan(0);
        expect(shown.text).toContain('Jan Fisek');
        await expect(page.locator('#tree-container')).toBeHidden();
        await expect(page.locator('.toolbar').first()).toBeHidden();
        await page.emulateMedia({ media: 'screen' });
    });

    test('the window\'s protection (spec 151 §6): the bar\'s choice before Print, print shows what the window does', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
        await openApp(page);
        await seedFisek(page);
        const w = win(page);
        // Karel's page has nobody living: no choice in the bar.
        await page.evaluate(() => window.Strom.UI.showPersonPage('karel' as never));
        await expect(w.locator('h1')).toContainText('Karel Fisek');
        await expect(w.locator('.pp-head .pv-compact')).toBeHidden();
        // Jan's has his living granddaughter: the choice stands before Print, the Settings' default (nothing remembered).
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        const btn = w.locator('.pp-head .pv-compact');
        await expect(btn).toBeVisible();
        await expect(btn).toContainText('Initials');
        expect(await btn.evaluate((el) => el.nextElementSibling?.classList.contains('pp-print'))).toBe(true);
        await btn.click();
        const pop = page.locator('.pv-pop');
        await expect(pop.locator('input[name="pv-pop"][value="initials"]')).toBeChecked();
        await expect(pop.locator('.pv-origin')).toBeVisible();
        await expect(pop.locator('.pv-pop-line')).toContainText('The window and its print follow this choice');
        await page.keyboard.press('Escape');
        await expect(pop).toHaveCount(0);
        await expect(btn).toBeFocused();

        // Print under the protection: the living granddaughter's name nowhere on the sheet.
        await page.evaluate(() => { window.print = () => {}; });
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        let printed = await w.evaluate((el) => (el as HTMLElement).innerText);
        expect(printed).toContain('Jan Fisek');
        expect(printed).not.toContain('Evelina');
        await expect(btn).toBeHidden();
        // The sheet's footer says it is protected (the window's title and line, the mode, the page), for the print only.
        const footer = (): Promise<string | null> => page.evaluate(() => document.getElementById('pp-print-footer')?.textContent ?? null);
        expect(await footer()).toMatch(/@bottom-center \{ content: "Person page · Jan Fisek[^"]* · protected: Initials \+ birth year · page " counter\(page\);/);
        await page.emulateMedia({ media: 'screen' });
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        expect(await footer()).toBeNull();

        // Full data for the window: shown and printed, never remembered for the saved page.
        await windowPrivacy(page, 'full');
        await expect(btn).toContainText('Full');
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        printed = await w.evaluate((el) => (el as HTMLElement).innerText);
        expect(printed).toContain('Evelina Mala');
        // Full details: nothing protected, no footer.
        expect(await footer()).toBeNull();
        await page.emulateMedia({ media: 'screen' });
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
        // A choice remembered by saving is the next window's preset.
        await dlg.locator('input[name="ppx-privacy"][value="minimal"]').check();
        await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        await expect(dlg).toBeHidden();
        await page.evaluate(() => window.Strom.UI.closePersonPage());
        await expect(w).toBeHidden();
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        await expect(w.locator('.pp-head .pv-compact')).toContainText('Surname');
        await w.locator('.pp-head .pv-compact').click();
        await expect(page.locator('.pv-pop .pv-origin')).toContainText(/tree/i);
    });

    test('phone: the window\'s protection is the first item of ⋯, a sheet with the block', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.clock.setFixedTime(new Date('2026-06-15T12:00:00Z'));
        await openApp(page);
        await seedFisek(page);
        const w = win(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await expect(w.locator('.pp-head .pv-compact')).toBeHidden();
        await w.locator('.pp-more').click();
        const first = w.locator('.pp-menu [role="menuitem"]:visible').first();
        await expect(first).toHaveAttribute('data-pp-menu', 'privacy');
        await expect(first).toContainText('Protecting living people');
        await expect(first).toContainText('Initials');
        await first.click();
        const sheet = page.locator('.pv-sheet');
        await expect(sheet).toBeVisible();
        await expect(w.locator('.pp-body')).not.toContainText('Evelina');
        await sheet.locator('input[name="pv-pop"][value="full"]').check();
        await expect(w.locator('.pp-body')).toContainText('Evelina Mala');
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw).toBeLessThanOrEqual(390);
        await page.keyboard.press('Escape');
        await expect(sheet).toHaveCount(0);
        // Nobody living on Karel's page: no such item.
        await page.evaluate(() => window.Strom.UI.showPersonPage('karel' as never));
        await expect(w.locator('h1')).toContainText('Karel Fisek');
        await w.locator('.pp-more').click();
        await expect(w.locator('.pp-menu [data-pp-menu="privacy"]')).toHaveCount(0);
    });

    test('Print waits for the images below the fold: none is printed as an empty frame', async ({ page }) => {
        // Regression: the gallery's images load lazily; print() came before they did, the sheet had empty frames.
        await page.route('**/pp-lazy-print.jpg', (route) => route.fulfill({
            status: 200, contentType: 'image/jpeg', body: Buffer.from(IMG.slice(IMG.indexOf(',') + 1), 'base64'),
        }));
        await page.setViewportSize({ width: 1280, height: 420 });
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        const w = win(page);
        const gal = w.locator('#pp-sec-materials .pp-gal-img');
        await expect(gal).toHaveCount(1);
        // The gallery's image as one still to load: an address, far below the fold of a long page (the
        // browser loads a lazy image only within a screenful or two of the view).
        await gal.evaluate((el) => {
            const far = document.createElement('div');
            far.style.height = '9000px';
            el.closest('#pp-sec-materials')!.before(far);
            const img = document.createElement('img');
            img.className = 'pp-gal-img';
            img.loading = 'lazy';
            img.alt = '';
            img.src = '/pp-lazy-print.jpg';
            el.replaceWith(img);
        });
        expect(await gal.evaluate((el) => (el as HTMLImageElement).loading)).toBe('lazy');
        expect(await gal.evaluate((el) => (el as HTMLImageElement).complete)).toBe(false);
        await page.evaluate(() => {
            const g = window as unknown as { __printed?: { imgs: number; drawn: number } };
            window.print = () => {
                const imgs = [...document.querySelectorAll<HTMLImageElement>('#person-page-modal img')];
                g.__printed = { imgs: imgs.length, drawn: imgs.filter((i) => i.complete && i.naturalWidth > 0).length };
            };
        });
        await w.locator('.pp-print').click();
        await expect.poll(() => page.evaluate(() => (window as unknown as { __printed?: unknown }).__printed ?? null)).not.toBeNull();
        const printed = await page.evaluate(() => (window as unknown as { __printed: { imgs: number; drawn: number } }).__printed);
        expect(printed.imgs).toBeGreaterThan(0);
        expect(printed.drawn).toBe(printed.imgs);
    });

    test('paragraphs with their own spacing keep it in the window and the file (the notes, the sources\' intro, a couple chapter\'s foot)', async ({ page, browser }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.loadDemoTree());
        await page.evaluate(() => window.Strom.UI.showPersonPage('demo_johan' as never));
        const w = win(page);
        await expect(w.locator('h1')).toContainText('Johan Berg');
        // The page's "p { margin: 0 }" reset must not win over a paragraph's own margins.
        const expected: [string, string, string][] = [
            ['.pp-notes-text', 'marginTop', '8px'],
            ['.pp-src-intro', 'marginTop', '4px'],
            ['.pp-src-intro', 'marginBottom', '12px'],
            ['.pp-ch-foot', 'marginTop', '10px'],
            ['.pp-story-cont', 'marginTop', '14px'],
            ['.pp-ch-pair', 'marginTop', '1px'],
        ];
        const margins = (root: Page) => root.evaluate((list) => list.map(([sel, prop]) => {
            const el = document.querySelector(`.pp p${sel}`);
            return el ? getComputedStyle(el)[prop as 'marginTop'] : 'missing';
        }), expected);
        expect(await margins(page)).toEqual(expected.map(e => e[2]));

        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(readFileSync(await download.path(), 'utf-8'), { waitUntil: 'load' });
        expect(await margins(filePage)).toEqual(expected.map(e => e[2]));
        await ctx.close();
    });

    test('Ancestors (1031): the fan under the family; a tap opens the ancestor, Back returns; ＋ zooms; the wheel scrolls with a hint, Ctrl zooms; print shows it whole', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        const w = win(page);
        const sec = w.locator('#pp-sec-ancestors');
        await expect(sec).toBeVisible();
        // Jan has children: the two-way fan by default (157 P1); "Ancestors" brings the half circle of 1031.
        await expect(sec.locator('.pp-anc-meta')).toHaveText(/^4 generations of ancestors · 2 generations of descendants · /);
        await sec.locator('[data-pp-fan-shape="half"]').click();
        await expect(sec.locator('.pp-anc-meta')).toHaveText('4 generations · 2 people');
        await expect(w.locator('.pp-toc .pp-toc-link', { hasText: 'Ancestors' })).toHaveCount(1);
        const fan = sec.locator('.pp-anc-fan');
        // 380 px, and the band the buttons' corner needs under the fan's foot (1101: the fan keeps its size).
        const grow = await fan.evaluate(f => parseFloat(f.style.getPropertyValue('--fan-grow')) || 0);
        expect(grow).toBeGreaterThan(0);
        expect(grow).toBeLessThanOrEqual(20);
        expect(Math.round((await fan.boundingBox())!.height)).toBe(380 + grow);
        const svg = fan.locator('svg').first();
        // The whole fan as the zoom fits it to the surface.
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await page.waitForTimeout(400);
        const vb0 = await svg.getAttribute('viewBox');
        // Desktop: ＋ − ⛶; no tap line (a mouse).
        await expect(fan.locator('[data-fan-zoom-act]')).toHaveCount(3);
        await expect(sec.locator('.pp-anc-tap')).toBeHidden();

        // ＋ zooms in, ⛶ returns to the whole fan.
        await fan.locator('[data-fan-zoom-act="in"]').click();
        await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(vb0);
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await expect.poll(() => svg.getAttribute('viewBox')).toBe(vb0);

        // The wheel without Ctrl scrolls the page and shows the hint; the fan stays.
        const body = w.locator('.pp-body');
        await fan.scrollIntoViewIfNeeded();
        const box = (await fan.boundingBox())!;
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        const top0 = await body.evaluate((el) => el.scrollTop);
        await page.mouse.wheel(0, 120);
        await expect(fan.locator('[data-fan-zoom-hint]')).toBeVisible();
        await expect.poll(() => body.evaluate((el) => el.scrollTop)).toBeGreaterThan(top0);
        expect(await svg.getAttribute('viewBox')).toBe(vb0);
        await expect(fan.locator('[data-fan-zoom-hint]')).toBeHidden({ timeout: 3000 });
        // With Ctrl it zooms.
        const box2 = (await fan.boundingBox())!;
        await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
        await page.keyboard.down('Control');
        await page.mouse.wheel(0, -120);
        await page.keyboard.up('Control');
        await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(vb0);
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await expect.poll(() => svg.getAttribute('viewBox')).toBe(vb0);

        // A tap on the father's sector opens his page in the same window; Back returns.
        const father = fan.locator('.fan-sector[data-fan-ahnentafel="2"]');
        await expect(father).toHaveAttribute('data-fan-person', /.+/);
        // Polled: Fit draws the fan again for the new view, and a label read just as it is replaced
        // is detached (no box). The point stays the same, the click lands on the new drawing.
        const boxes: { x: number; y: number; width: number; height: number }[] = [];
        await expect.poll(async () => {
            const b = await father.locator('text').first().boundingBox();
            if (b) boxes.push(b);
            return b !== null;
        }).toBe(true);
        const fb = boxes[boxes.length - 1];
        // The click opens the sector's menu (spec 158): who it is, their page first (Enter runs it).
        await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
        const menu = page.locator('.fan-menu');
        await expect(menu.locator('.fan-menu-name')).toHaveText('Vaclav Fisek');
        await expect(menu.locator('.fan-menu-sub')).toContainText('father');
        await expect(menu.locator('[role="menuitem"]')).toHaveText(['Person page']);
        await expect(menu.locator('[data-fan-menu="page"]')).toBeFocused();
        // Esc closes it, the page stays.
        await page.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await page.mouse.click(fb.x + fb.width / 2, fb.y + fb.height / 2);
        await expect(menu).toBeVisible();
        await page.keyboard.press('Enter');
        await expect(menu).toHaveCount(0);
        await expect(w.locator('h1')).toContainText('Vaclav Fisek');
        // The father has no known parent: no Ancestors section.
        await expect(w.locator('#pp-sec-ancestors')).toHaveCount(0);
        await w.locator('.pp-back').click();
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        // The centre does nothing.
        const focus = w.locator('#pp-sec-ancestors .fan-focus');
        const cb = (await focus.boundingBox())!;
        await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height * 0.75);
        await page.waitForTimeout(400);
        await expect(page.locator('.fan-menu')).toHaveCount(0);
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await expect(w.locator('.pp-back')).toBeHidden();

        // Print: the section open, the whole fan, no buttons and no hint. The printed
        // surface may have another aspect than the screen's, so the fitted viewBox may
        // differ from vb0: what counts is that it holds the whole drawing again.
        const holdsWholeFan = () => w.locator('#pp-sec-ancestors svg').first().evaluate((el) => {
            const svgEl = el as SVGSVGElement;
            const [x, y, vw, vh] = (svgEl.getAttribute('viewBox') ?? '').split(/\s+/).map(Number);
            const b = svgEl.getBBox();
            const eps = 0.5;
            return x <= b.x + eps && y <= b.y + eps && x + vw >= b.x + b.width - eps && y + vh >= b.y + b.height - eps;
        });
        expect(await holdsWholeFan()).toBe(true);
        await w.locator('#pp-sec-ancestors [data-fan-zoom-act="in"]').click();
        await expect.poll(holdsWholeFan).toBe(false);
        await page.evaluate(() => { window.print = () => {}; });
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        const psec = w.locator('#pp-sec-ancestors');
        await expect(psec.locator('svg').first()).toBeVisible();
        await expect.poll(holdsWholeFan).toBe(true);
        await expect(psec.locator('.pp-anc-zoom')).toBeHidden();
        await expect(psec.locator('[data-fan-zoom-hint]')).toBeHidden();
        expect(await psec.evaluate((el) => getComputedStyle(el).breakInside)).toBe('avoid');
        await page.emulateMedia({ media: 'screen' });
    });

    test('the fan (157 P1): two-way by family lines for a person with children; the switch is remembered; the saved page and print draw the choice', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await fullDataWindows(page);
        await openPageFromMenu(page);
        const w = win(page);
        const sec = w.locator('#pp-sec-ancestors');
        const shape = (v: string) => sec.locator(`[data-pp-fan-shape="${v}"]`);
        const color = (v: string) => sec.locator(`[data-pp-fan-color="${v}"]`);
        await expect(shape('two')).toHaveAttribute('aria-pressed', 'true');
        await expect(color('rod')).toHaveAttribute('aria-pressed', 'true');
        await expect(sec.locator('svg.fan-svg')).toHaveAttribute('data-fan-shape', 'two');
        // Children, the granddaughter and the partners below the centre.
        for (const id of ['petr', 'rosa', 'eva', 'marie']) await expect(sec.locator(`.fan-sector[data-fan-person="${id}"]`)).toHaveCount(1);
        // The legend of the family lines: the father's side under its heading.
        const legend = sec.locator('.pp-anc-legend');
        await expect(legend.locator('.pp-anc-lg-h').first()).toHaveText("Father's side");
        await expect(legend.locator('.pp-anc-lg-i').first()).toContainText('Fisek · ');
        // The whole two-way fan keeps clear of ＋ − ⛶.
        const fan = sec.locator('.pp-anc-fan');
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await page.waitForTimeout(400);
        expect(await underButtons(fan)).toEqual([]);
        // A tap on a descendant opens her page; Back returns.
        const rosa = fan.locator('.fan-sector[data-fan-person="rosa"] text').first();
        const rb = (await rosa.boundingBox())!;
        await page.mouse.click(rb.x + rb.width / 2, rb.y + rb.height / 2);
        // The click's menu (spec 158): her page.
        await page.locator('.fan-menu [data-fan-menu="page"]').click();
        await expect(w.locator('h1')).toContainText('Rosa Fiskova');
        await w.locator('.pp-back').click();
        await expect(w.locator('h1')).toContainText('Jan Fisek');

        // Sex: no legend; Ancestors: the half circle. Kept for person pages on this device.
        await color('gender').click();
        await expect(color('gender')).toHaveAttribute('aria-pressed', 'true');
        await expect(legend).toHaveCount(0);
        await shape('half').click();
        await expect(sec.locator('svg.fan-svg')).toHaveAttribute('data-fan-shape', 'half');
        expect(JSON.parse((await page.evaluate(() => localStorage.getItem('strom.personPage.fan')))!)).toEqual({ shape: 'half', color: 'gender' });
        // Karel has no child: no shape to choose, the colours as chosen.
        await page.evaluate(() => window.Strom.UI.showPersonPage('karel' as never));
        await expect(w.locator('h1')).toContainText('Karel Fisek');
        await expect(sec.locator('[data-pp-fan-shape]')).toHaveCount(0);
        await expect(color('gender')).toHaveAttribute('aria-pressed', 'true');
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        await expect(shape('half')).toHaveAttribute('aria-pressed', 'true');

        // Lines: the four grandparents' lines; the file and print draw that, without the switch.
        await color('line').click();
        await expect(legend.locator('.pp-anc-lg-i')).toHaveCount(4);
        await page.evaluate(() => { window.print = () => {}; });
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        await expect(sec.locator('.pp-anc-switch')).toBeHidden();
        await expect(legend).toBeVisible();
        await page.emulateMedia({ media: 'screen' });
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        const anc = html.match(/<section class="pp-sec pp-sec--ancestors"[\s\S]*?<\/section>/)![0];
        expect(anc).toContain('data-fan-shape="half"');
        expect(anc).not.toContain('pp-anc-switch');
        expect(anc.match(/class="pp-anc-lg-i"/g)).toHaveLength(4);
        await shape('two').click();
        await color('rod').click();
        const [download2] = await Promise.all([page.waitForEvent('download'), (async () => {
            await w.locator('.pp-save').click();
            await dlg.locator('[data-ppx="save"]').click();
        })()]);
        const two = readFileSync(await download2.path(), 'utf-8');
        expect(two).toContain('data-fan-shape="two"');
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const file = await ctx.newPage();
        await file.setContent(two, { waitUntil: 'load' });
        await expect(file.locator('#pp-sec-ancestors .pp-anc-legend')).toBeVisible();
        await expect(file.locator('#pp-sec-ancestors .pp-anc-switch')).toHaveCount(0);
        await ctx.close();
    });

    test('Ancestors (1031): the saved file carries the fan with its zoom; the wheel needs Ctrl there too; print hides the buttons', async ({ page, browser }) => {
        await openApp(page);
        await seedFisek(page);
        await openPageFromMenu(page);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('id="pp-sec-ancestors"');
        expect(html).toContain('data-fan-zoom ');
        // A single page is not a set: the sectors carry titles, no links.
        expect(html.match(/<section class="pp-sec pp-sec--ancestors"[\s\S]*?<\/section>/)![0]).not.toContain('<a href=');

        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const file = await ctx.newPage();
        await file.setContent(html, { waitUntil: 'load' });
        const fan = file.locator('#pp-sec-ancestors .pp-anc-fan');
        await expect(fan).toBeVisible();
        const svg = fan.locator('svg').first();
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await file.waitForTimeout(400);
        const vb0 = await svg.getAttribute('viewBox');
        await fan.locator('[data-fan-zoom-act="in"]').click();
        await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(vb0);
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await expect.poll(() => svg.getAttribute('viewBox')).toBe(vb0);
        await fan.scrollIntoViewIfNeeded();
        const box = (await fan.boundingBox())!;
        await file.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await file.mouse.wheel(0, 120);
        await expect(fan.locator('[data-fan-zoom-hint]')).toBeVisible();
        expect(await svg.getAttribute('viewBox')).toBe(vb0);
        await file.keyboard.down('Control');
        await file.mouse.wheel(0, -120);
        await file.keyboard.up('Control');
        await expect.poll(() => svg.getAttribute('viewBox')).not.toBe(vb0);
        await file.emulateMedia({ media: 'print' });
        await expect(fan.locator('.pp-anc-zoom')).toBeHidden();
        await expect(svg).toBeVisible();
        await ctx.close();
    });
});

/**
 * Karl Hollerbach (1900–1975) of Capkov and Wien: his places with positions, a
 * partner born in Lhota, a son who died in Graz, a LIVING daughter who
 * emigrated to Toronto (far: the world inset).
 */
async function seedTraveller(page: Page): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        karl: P('karl', 'Karl', 'Hollerbach', 'male', {
            birthDate: '1900-03-03', birthPlace: 'Capkov', deathDate: '1975-08-08', deathPlace: 'Wien',
            partnerships: ['u1'], childIds: ['otto', 'lena'],
            events: [{ id: 'k1', type: 'military', date: '1918', place: 'Graz' }],
        }),
        berta: P('berta', 'Berta', 'Kral', 'female', { birthDate: '1902', birthPlace: 'Lhota', deathDate: '1980', partnerships: ['u1'], childIds: ['otto', 'lena'] }),
        otto: P('otto', 'Otto', 'Hollerbach', 'male', { birthDate: '1927', deathDate: '1990', deathPlace: 'Hollerau', parentIds: ['karl', 'berta'] }),
        lena: P('lena', 'Magdalena', 'Hollerbachova', 'female', {
            birthDate: '1950-06-06', birthPlace: 'Wien', parentIds: ['karl', 'berta'],
            events: [{ id: 'l1', type: 'emigration', date: '1975', place: 'Toronto' }],
        }),
    };
    const partnerships = {
        u1: { id: 'u1', person1Id: 'karl', person2Id: 'berta', childIds: ['otto', 'lena'], status: 'married', startDate: '1925-05-05', startPlace: 'Wien' },
    };
    const places = {
        capkov: { lat: 49.85, lon: 15.2 }, wien: { lat: 48.21, lon: 16.37 }, graz: { lat: 47.07, lon: 15.44 },
        lhota: { lat: 49.9, lon: 15.3 }, linz: { lat: 48.31, lon: 14.29 }, toronto: { lat: 43.65, lon: -79.38 },
    };
    await page.evaluate(async ({ persons, partnerships, places }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, places } as never, 'Hollerbach');
        await window.Strom.TreeRenderer.setFocus('karl' as never);
    }, { persons, partnerships, places });
    await expect(card(page, 'Karl')).toBeVisible();
}

test.describe('person page 2: places of life and the life chart', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('three marriages: the upright tree on a desktop, a union a row, the children in three columns (round 2)', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => {
            const D = window.Strom.DataManager;
            const data = D.getData() as unknown as { persons: Record<string, Record<string, unknown>>; partnerships: Record<string, Record<string, unknown>> };
            const jan = data.persons['jan'] as { partnerships: string[] };
            for (const [k, name] of [['u3', 'Ludmila'], ['u4', 'Terezie']]) {
                data.persons[`w${k}`] = { id: `w${k}`, firstName: name, lastName: 'Fiskova', gender: 'female', isPlaceholder: false,
                    parentIds: [], childIds: [], partnerships: [k], birthDate: '1866', deathDate: '1931' };
                data.partnerships[k] = { id: k, person1Id: 'jan', person2Id: `w${k}`, childIds: [], status: 'married' };
                jan.partnerships.push(k);
            }
            for (const k of ['k3', 'k4', 'k5', 'k6']) {
                data.persons[k] = { id: k, firstName: `Kid${k}`, lastName: 'Fisek', gender: 'male', isPlaceholder: false,
                    parentIds: ['jan', 'marie'], childIds: [], partnerships: [], birthDate: '1895', deathDate: '1960' };
                (data.persons['jan'].childIds as string[]).push(k);
                (data.persons['marie'].childIds as string[]).push(k);
                (data.partnerships['u1'].childIds as string[]).push(k);
            }
        });
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        const rail = w.locator('.pp-rail--wide');
        await expect(rail).toBeVisible();
        await expect(w.locator('.pp-ft')).toHaveCount(0);
        await expect(rail.locator('.pp-rail-u')).toHaveCount(3);
        // The partner on the left, the union's children on the right, three in a row.
        const u1 = rail.locator('.pp-rail-u').first();
        const side = (await u1.locator('.pp-rail-side').boundingBox())!;
        const kids = (await u1.locator('.pp-rail-kids').boundingBox())!;
        expect(kids.x).toBeGreaterThan(side.x + side.width - 1);
        const tops = await u1.locator('.pp-rail-kidgrid > *').evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().top)));
        expect(tops.filter(t => t === tops[0])).toHaveLength(3);
        const fits = await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
    });

    test('the life chart: the line of a former partner ends at the dated divorce, faded out, not at today (1106)', async ({ page }) => {
        await openApp(page);
        await fullDataWindows(page);
        await page.evaluate(async () => {
            const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
                ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
            const persons = {
                leo: P('leo', 'Leopoldine', 'Tvrdonova', 'female', { birthDate: '1980-04-04', partnerships: ['u1'] }),
                rad: P('rad', 'Radomil', 'Quastek', 'male', { birthDate: '1978-02-02', partnerships: ['u1'] }),
            };
            const partnerships = {
                u1: { id: 'u1', person1Id: 'rad', person2Id: 'leo', childIds: [], status: 'divorced', startDate: '2009-06-06', endDate: '2015-03-03' },
            };
            await window.Strom.DataManager.importAsNewTree({ persons, partnerships } as never, 'Tvrdonova');
            await window.Strom.TreeRenderer.setFocus('leo' as never);
            window.Strom.UI.showPersonPage('leo' as never);
        });
        const chart = win(page).locator('.pp-chart-set:visible');
        const line = chart.locator('.pp-ch-ln--partner');
        await expect(line).toHaveCount(1);
        await line.scrollIntoViewIfNeeded();
        await expect(line).toHaveClass(/pp-ch-ln--fe/);
        await expect(line).not.toHaveClass(/pp-ch-ln--on/);
        await expect(line.locator('.pp-ch-lb')).toHaveText('Radomil');
        const geo = await chart.evaluate((c) => {
            const r = (s: string) => c.querySelector(s)!.getBoundingClientRect();
            const ln = c.querySelector('.pp-ch-ln--partner')!;
            const mid = (s: string) => (r(s).left + r(s).right) / 2;
            return { end: r('.pp-ch-ln--partner').right, today: mid('.pp-ch-end--today .pp-ch-tick'), divorce: mid('.pp-ch-mk--divorce .pp-ch-tick'),
                bg: getComputedStyle(ln).backgroundImage };
        });
        // The line stops at the divorce mark, well short of "today", and fades out there.
        expect(Math.abs(geo.end - geo.divorce)).toBeLessThan(4);
        expect(geo.today - geo.end).toBeGreaterThan(100);
        expect(geo.bg).toContain('linear-gradient');
    });

    test('the map with its list, Children’s places and selection; a place in the header scrolls to it; the chart leads to the timeline', async ({ page }) => {
        await openApp(page);
        await seedTraveller(page);
        await fullDataWindows(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        const sec = w.locator('#pp-sec-places');
        await expect(sec.locator('.pp-map')).toBeVisible();
        await expect(sec.locator('.pp-map-row', { hasText: 'Capkov' })).toBeVisible();
        await expect(sec.locator('h2')).toHaveText('Places of life');
        // Children's places: on, the hollow points; off, gone (the page stays where it was).
        const kids = sec.locator('[data-pp-switch="kidPlaces"]');
        await expect(kids).toHaveAttribute('aria-checked', 'true');
        await expect(sec.locator('.pp-map-pt--rel')).not.toHaveCount(0);
        await expect(sec.locator('.pp-map-row--rel', { hasText: 'Toronto' })).toBeVisible();
        await kids.click();
        await expect(w.locator('[data-pp-switch="kidPlaces"]')).toHaveAttribute('aria-checked', 'false');
        await expect(w.locator('#pp-sec-places .pp-map-pt--rel')).toHaveCount(0);
        await w.locator('[data-pp-switch="kidPlaces"]').click();
        await expect(w.locator('#pp-sec-places .pp-map-pt--rel')).not.toHaveCount(0);

        // A point selects its row; the selected row clicked again leads to the place's first event.
        await sec.locator('.pp-map-pt[data-pp-map-place="wien"]').click();
        await expect(sec.locator('.pp-map-pt[data-pp-map-place="wien"]')).toHaveClass(/is-sel/);
        const row = sec.locator('.pp-map-row[data-pp-map-place="wien"]');
        await expect(row).toHaveClass(/is-sel/);
        const osa = await row.getAttribute('data-pp-osa');
        expect(osa).toMatch(/^osa-1925-/);
        await row.click();
        await expect(w.locator(`#${osa}`)).toHaveClass(/pp-osa-flash/);
        await expect(w.locator(`#${osa}`)).toBeInViewport();

        // A place in the header: the page scrolls to the map and selects it, the window stays (§1.6).
        await w.locator('.pp-body').evaluate((el) => { el.scrollTop = 0; });
        await w.locator('#pp-sec-facts [data-pp-place="Capkov"]').click();
        await expect(sec.locator('.pp-map-row[data-pp-map-place="capkov"]')).toHaveClass(/is-sel/);
        await expect(sec.locator('.pp-map')).toBeInViewport();
        await expect(w).toBeVisible();

        // The chart above the text timeline: a mark leads to its row.
        const chart = w.locator('#pp-sec-timeline .pp-chart');
        await expect(chart).toBeVisible();
        const mark = chart.locator('a.pp-ch-mk--event[data-pp-osa]').first();
        const target = await mark.getAttribute('data-pp-osa');
        expect(target).toMatch(/^osa-/);
        // A mark is a zero-width anchor (a 16 px ::before hit area): its label is clicked.
        await mark.locator('.pp-ch-ml').click();
        await expect(w.locator(`#${target}`)).toHaveClass(/pp-osa-flash/);
        await expect(w.locator(`#${target}`)).toBeInViewport();
        // The chart is drawn for the column it has (one set, the ResizeObserver's width).
        await expect(chart.locator('.pp-chart-set--one')).toHaveCount(1);
        // Children's events off hides the children's lines too.
        await expect(chart.locator('.pp-ch-kid').first()).toBeVisible();
        await w.locator('[data-pp-switch="childEvents"]').click();
        await expect(chart.locator('.pp-ch-kid').first()).toBeHidden();
    });

    test('Open in map closes the window at the place; the toast brings the page back', async ({ page }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        await w.locator('#pp-sec-places .pp-map-pt[data-pp-map-place="wien"]').click();
        await w.locator('[data-pp-action="map:open"]').click();
        await expect(w).toHaveCount(0);
        const toast = page.locator('.toast[data-kind="person-page"]');
        await expect(toast).toContainText('Map: Wien');
        await toast.locator('.toast-action').click();
        await expect(win(page).locator('h1')).toContainText('Karl Hollerbach');
        await expect(win(page).locator('#pp-sec-places .pp-map-row[data-pp-map-place="wien"]')).toHaveClass(/is-sel/);
    });

    test('the saved file: the map and the chart, anchors without JavaScript, nothing of the living daughter', async ({ page, browser }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        await windowPrivacy(page, 'full');
        await expect(w.locator('#pp-sec-places .pp-map-row', { hasText: 'Toronto' })).toBeVisible();
        await expect(w.locator('.pp-chart')).toContainText('Magdalena');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg.locator('input[name="ppx-privacy"][value="initials"]')).toBeChecked();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('id="pp-sec-places"');
        expect(html).toContain('class="pp-chart"');
        for (const word of ['Magdalena', 'Toronto', '1950-06-06']) expect(html).not.toContain(word);
        expect(html).not.toMatch(/https?:\/\/[^"'\s]*(tile|openstreetmap)/i);

        const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
        const plain = await noJs.newPage();
        await plain.setContent(html, { waitUntil: 'load' });
        await expect(plain.locator('.pp-map')).toBeVisible();
        await expect(plain.locator('.pp-chart-set--wide')).toBeVisible();
        await expect(plain.locator('.pp-chart-set--narrow')).toBeHidden();
        // A chart mark is a plain fragment link to its timeline row.
        const href = await plain.locator('.pp-chart-set--wide a[href^="#osa-"]').first().getAttribute('href');
        expect(await plain.locator(href!).count()).toBe(1);
        // Places in the text lead to the map.
        await expect(plain.locator('#pp-sec-facts a.pp-place-link[href="#pp-sec-places"]').first()).toBeVisible();
        await noJs.close();

        // With JavaScript a point selects its row.
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        await filePage.locator('.pp-map-pt[data-pp-map-place="wien"]').click();
        await expect(filePage.locator('.pp-map-row[data-pp-map-place="wien"]')).toHaveClass(/is-sel/);
        await ctx.close();
    });

    test('wide screens (round 4): the map and the chart over a column of up to 960 px, text 660 px, the contents 48 px off; under 1280 px as before', async ({ page, browser }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedTraveller(page);
        // Notes and a story: sections enough for the contents.
        await page.evaluate(() => {
            const karl = (window.Strom.DataManager.getData() as unknown as { persons: Record<string, Record<string, unknown>> }).persons['karl'];
            karl.notes = 'A tailor who moved often.';
            karl.story = { status: 'approved', title: 'The travelling tailor', text: 'Karl left Capkov young and kept moving south.' };
        });
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        await expect(w.locator('.pp-map')).toBeVisible();
        await expect(w.locator('.pp-toc')).toBeVisible();
        const box = async (root: Page | ReturnType<typeof win>, sel: string) => (await root.locator(sel).first().boundingBox())!;
        const check = async (root: Page | ReturnType<typeof win>) => {
            const pp = await box(root, '.pp');
            expect(pp.width).toBeGreaterThan(900);
            expect(pp.width).toBeLessThanOrEqual(960);
            for (const wide of ['.pp-map', '.pp-chart-host']) expect((await box(root, wide)).width).toBeCloseTo(pp.width, 0);
            for (const text of ['.pp-hero', '.pp-map-list']) expect((await box(root, text)).width).toBeLessThanOrEqual(660);
            const toc = await box(root, '.pp-toc');
            expect(pp.x - (toc.x + toc.width)).toBeCloseTo(48, 0);
            expect(toc.width).toBeCloseTo(150, 0);
        };
        await check(w);
        // The map keeps 2 : 1.
        const map = await box(w, '.pp-map-svg');
        expect(map.width / map.height).toBeCloseTo(2, 1);

        // The saved file: the same column, centred.
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        await check(filePage);
        const layout = await box(filePage, '.pp-file-layout');
        const [toc, pp] = [await box(filePage, '.pp-toc'), await box(filePage, '.pp')];
        expect(Math.abs((toc.x - layout.x) - (layout.x + layout.width - (pp.x + pp.width)))).toBeLessThan(90);
        // Under 1280 px: one column of 680 px as before.
        await filePage.setViewportSize({ width: 1200, height: 900 });
        expect((await box(filePage, '.pp')).width).toBeLessThanOrEqual(680);
        expect((await box(filePage, '.pp-map')).width).toBeLessThanOrEqual(680);
        await ctx.close();
        await page.setViewportSize({ width: 1200, height: 900 });
        expect((await box(w, '.pp')).width).toBeLessThanOrEqual(680);
    });
});

test.describe('person page 2: a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('the life chart\'s shorter rows keep the ages off the periods and each mark off its year', async ({ page }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const chart = win(page).locator('.pp-chart');
        await chart.scrollIntoViewIfNeeded();
        const gaps = await chart.evaluate((c) => {
            const bottom = (s: string) => Math.max(...[...c.querySelectorAll(s)].map(e => e.getBoundingClientRect().bottom));
            const top = (s: string) => Math.min(...[...c.querySelectorAll(s)].map(e => e.getBoundingClientRect().top));
            const marks = [...c.querySelectorAll('.pp-ch-mk')].filter(m => m.querySelector('.pp-ch-gl') && m.querySelector('.pp-ch-ml'))
                .map(m => m.querySelector('.pp-ch-ml')!.getBoundingClientRect().top - m.querySelector('.pp-ch-gl')!.getBoundingClientRect().bottom);
            return { ages: top('.pp-ch-pl') - bottom('.pp-ch-ages span'), marks };
        });
        expect(gaps.ages).toBeGreaterThanOrEqual(-0.5);
        expect(gaps.marks.length).toBeGreaterThan(0);
        for (const g of gaps.marks) expect(g).toBeGreaterThanOrEqual(-0.5);
    });
});

test.describe('person page 2: the saved file follows the window\'s switches', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('Children\'s events and Children\'s places off in the window: the file starts with both off', async ({ page, browser }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        await w.locator('[data-pp-switch="childEvents"]').click();
        await w.locator('[data-pp-switch="kidPlaces"]').click();
        await expect(w.locator('[data-pp-switch="childEvents"]')).toHaveAttribute('aria-checked', 'false');
        await expect(w.locator('[data-pp-switch="kidPlaces"]')).toHaveAttribute('aria-checked', 'false');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await dlg.locator('input[name="ppx-privacy"][value="full"]').check();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toMatch(/<article class="pp pp-no-kids"/);
        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const filePage = await ctx.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        const sw = filePage.locator('[data-pp-switch="childEvents"]');
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        await expect(filePage.locator('.pp-row--kid').first()).toBeHidden();
        await expect(filePage.locator('.pp-chart .pp-ch-kid').first()).toBeHidden();
        // The children's places are not on the map (Toronto is the living daughter's, Hollerau the son's).
        await expect(filePage.locator('.pp-map-pt--rel')).toHaveCount(0);
        await expect(filePage.locator('.pp-map-row', { hasText: 'Hollerau' })).toHaveCount(0);
        // The file's own switch brings the children's rows back.
        await sw.click();
        await expect(filePage.locator('.pp-row--kid').first()).toBeVisible();
        await ctx.close();
    });
});

/**
 * The kinds of places above the map (spec 031 P2), the main map's chips and
 * its device setting: Karl has a birth (Capkov), a death (Wien), a marriage
 * (Wien) and military service (Graz).
 */
test.describe('person page 2: the kinds of places on the map', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    const own = (root: Page | Locator, key: string): Locator => root.locator(`.pp-map-row:not(.pp-map-row--rel)[data-pp-map-place="${key}"]`);

    test('the window: a chip switches its kind (the main map\'s setting), the map follows; the last kind on stays', async ({ page }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        const sec = w.locator('#pp-sec-places');
        const kinds = sec.locator('.pp-map-kinds');
        await expect(kinds).toHaveAttribute('role', 'group');
        await expect(kinds).toHaveAttribute('aria-label', 'Kinds of places');
        await expect(kinds.locator('[data-pp-kind]')).toHaveText(['✓*Births', '✓†Deaths', '✓⚭Marriages', '✓•Other events']);
        await expect(kinds.locator('[aria-pressed="true"]')).toHaveCount(4);
        await expect(own(sec, 'graz')).toBeVisible();

        // Other events off: Graz leaves the map and the list; the main map's setting follows.
        await kinds.locator('[data-pp-kind="event"]').click();
        const chip = (k: string) => w.locator(`#pp-sec-places [data-pp-kind="${k}"]`);
        await expect(chip('event')).toHaveAttribute('aria-pressed', 'false');
        await expect(chip('event')).toBeFocused();
        await expect(own(w, 'graz')).toHaveCount(0);
        await expect(own(w, 'wien')).toBeVisible();
        expect(await page.evaluate(() => window.Strom.SettingsManager.getMapKinds())).toEqual(['birth', 'death', 'wedding']);
        // Deaths and Marriages off: Capkov alone, its chip locked with the reason in its title.
        await chip('death').click();
        await chip('wedding').click();
        await expect(own(w, 'wien')).toHaveCount(0);
        // A single place: the list beside "where in the country" (its row not selectable).
        await expect(w.locator('#pp-sec-places .pp-map-row', { hasText: 'Capkov' })).toBeVisible();
        await expect(w.locator('#pp-sec-places .pp-map')).toHaveCount(0);
        await expect(chip('birth')).toHaveAttribute('aria-disabled', 'true');
        await expect(chip('birth')).toHaveAttribute('title', 'Place of birth and baptism. At least one kind stays on.');
        await chip('birth').click({ force: true });
        await expect(chip('birth')).toHaveAttribute('aria-pressed', 'true');
        expect(await page.evaluate(() => window.Strom.SettingsManager.getMapKinds())).toEqual(['birth']);
        // Back on: the map again.
        await chip('event').click();
        await expect(chip('birth')).not.toHaveAttribute('aria-disabled', 'true');
        await expect(w.locator('#pp-sec-places .pp-map')).toBeVisible();
        await expect(own(w, 'graz')).toBeVisible();
    });

    test('the saved file starts with the window\'s kinds, its chips switch them; without JavaScript the chosen map alone', async ({ page, browser }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        await w.locator('#pp-sec-places [data-pp-kind="event"]').click();
        await expect(w.locator('#pp-sec-places [data-pp-kind="event"]')).toHaveAttribute('aria-pressed', 'false');
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('data-pp-kinds="birth,death,wedding"');
        expect(html).not.toMatch(/https?:\/\/[^"'\s]*(tile|openstreetmap)/i);

        const noJs = await browser.newContext({ javaScriptEnabled: false, viewport: { width: 1280, height: 800 } });
        const plain = await noJs.newPage();
        await plain.setContent(html, { waitUntil: 'load' });
        await expect(plain.locator('.pp-map')).toBeVisible();
        await expect(own(plain, 'wien')).toBeVisible();
        await expect(own(plain, 'graz')).toHaveCount(0);
        await noJs.close();

        const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
        const file = await ctx.newPage();
        await file.setContent(html, { waitUntil: 'load' });
        const chip = (k: string) => file.locator(`[data-pp-kind="${k}"]`);
        await expect(chip('event')).toHaveAttribute('aria-pressed', 'false');
        // A place selected stays selected when the kinds change.
        await file.locator('.pp-map-pt[data-pp-map-place="wien"]').click();
        await chip('event').click();
        await expect(chip('event')).toHaveAttribute('aria-pressed', 'true');
        await expect(own(file, 'graz')).toBeVisible();
        await expect(own(file, 'wien')).toHaveClass(/is-sel/);
        await expect(file.locator('.pp-map')).toHaveCount(1);
        // Down to Births: Capkov alone, no map; its chip locked.
        for (const k of ['death', 'wedding', 'event']) await chip(k).click();
        await expect(file.locator('.pp-map')).toHaveCount(0);
        await expect(file.locator('.pp-map-row', { hasText: 'Capkov' })).toBeVisible();
        await expect(own(file, 'graz')).toHaveCount(0);
        await expect(chip('birth')).toHaveAttribute('aria-disabled', 'true');
        await expect(chip('birth')).toHaveAttribute('title', 'Place of birth and baptism. At least one kind stays on.');
        await chip('birth').click({ force: true });
        await expect(chip('birth')).toHaveAttribute('aria-pressed', 'true');
        // And back to all four: the map as the window drew it.
        for (const k of ['death', 'wedding', 'event']) await chip(k).click();
        await expect(file.locator('.pp-map')).toHaveCount(1);
        await expect(own(file, 'graz')).toBeVisible();
        await expect(own(file, 'wien')).toHaveClass(/is-sel/);
        await ctx.close();
    });
});

test.describe('person page 2: the kinds of places on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the chips wrap in the page, 44 px to touch, nothing wider than the screen', async ({ page }) => {
        await openApp(page);
        await seedTraveller(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('karl' as never));
        const w = win(page);
        const chips = w.locator('#pp-sec-places [data-pp-kind]');
        await expect(chips).toHaveCount(4);
        for (const h of await chips.evaluateAll(els => els.map(e => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
        const fits = await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
        await chips.nth(3).tap();
        await expect(w.locator('#pp-sec-places [data-pp-kind="event"]')).toHaveAttribute('aria-pressed', 'false');
    });
});

test.describe('a research tree with history', () => {
    test.use({ viewport: { width: 1280, height: 720 } });

    test('a link to the scan under each excerpt, at the event and in the source card, in the window and the file', async ({ page }) => {
        await openApp(page);
        await seedFisek(page, {
            url: 'https://example.org/register',
            excerpts: [
                { id: 'x1', dataUrl: IMG, width: 1, height: 1, sizeBytes: 100, pageUrl: 'https://example.org/scan/12' },
                { id: 'x2', dataUrl: IMG, width: 1, height: 1, sizeBytes: 100, caption: 'Second entry', pageUrl: 'https://example.org/scan/13' },
                { id: 'x3', dataUrl: IMG, width: 1, height: 1, sizeBytes: 100, caption: 'Third entry', pageUrl: 'javascript:alert(1)' },
            ],
        });
        await openPageFromMenu(page);
        const w = win(page);
        const atBirth = w.locator('#pp-ex-birth .pp-fig-scan a');
        await expect(atBirth).toHaveText('Scan in the archive ↗');
        await expect(atBirth).toHaveAttribute('href', 'https://example.org/scan/12');
        await expect(atBirth).toHaveAttribute('target', '_blank');
        await expect(atBirth).toHaveAttribute('rel', 'noopener noreferrer');
        // The source card: each excerpt its own scan (the unsafe one none), the register's page below.
        await w.locator('[data-pp-toggle="sources"]').click();
        await w.locator('[data-pp-toggle="s:s1"]').click();
        const cardBody = w.locator('#pp-src-s1-body');
        await expect(cardBody.locator('.pp-fig')).toHaveCount(2);
        await expect(cardBody.locator('.pp-fig-scan a')).toHaveCount(1);
        await expect(cardBody.locator('.pp-fig-scan a')).toHaveAttribute('href', 'https://example.org/scan/13');
        await expect(cardBody.locator('a', { hasText: 'Page in the archive' })).toHaveAttribute('href', 'https://example.org/register');
        await expect(w.locator('a[href^="javascript:"]')).toHaveCount(0);
        // The link opens apart, the image does not zoom.
        await page.context().route('https://example.org/**', (route) => route.fulfill({ body: 'scan' }));
        const [popup] = await Promise.all([page.waitForEvent('popup'), atBirth.click()]);
        expect(popup.url()).toBe('https://example.org/scan/12');
        await popup.close();
        await expect(page.locator('#attachment-overlay')).toBeHidden();

        // The file: the same links.
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toMatch(/<figure class="pp-fig" id="pp-ex-birth">[\s\S]*?<p class="pp-fig-scan"><a href="https:\/\/example\.org\/scan\/12" rel="noopener noreferrer" target="_blank">Scan in the archive ↗<\/a><\/p><\/figure>/);
        expect(html).toContain('href="https://example.org/scan/13" rel="noopener noreferrer" target="_blank"');
        expect(html).not.toContain('javascript:');
    });

    test('history rows with the legend, the History switch hides them, the file keeps the safe source link', async ({ page, browser }) => {
        // The research's events of the time: E1 (1866) in Jan's Čapkov, E2 hidden there.
        const ged = historyGed();
        await fakeBridge(page, { features: HISTORY_FEATURES, history: fakeHistory(), treeGed: ged, links: ['send', 'open', 'live', 'app', 'setup', 'experiment'] });
        await openResearch(page, { ged });
        await poll(page);
        const jan = await page.evaluate(() =>
            (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!.id);
        await page.evaluate((id) => window.Strom.UI.showPersonPage(id as never), jan);
        const w = win(page);
        await expect(w.locator('h1')).toContainText('Jan');

        const rows = w.locator('#pp-sec-timeline .pp-row--hist');
        await expect(rows).toHaveCount(1);
        await expect(rows.first()).toContainText('Austro-Prussian War; fighting around Čapkov.');
        await expect(rows.first().locator('a[href="https://example.org/war-1866"]')).toHaveAttribute('rel', 'noopener noreferrer');
        await expect(w.locator('#pp-sec-timeline')).not.toContainText('Vienna stock exchange crash');
        const legend = w.locator('#pp-sec-timeline .pp-legend:not(.pp-chart-legend)');
        await expect(legend).toBeVisible();
        // Only the kinds the rows carry: one regional event, so no "Local history" or "From records".
        await expect(legend.locator('.pp-hm')).toHaveCount(1);
        await expect(legend).toHaveText('◇Regional history');
        // Its own margin below (the page's paragraph reset does not take it): the first segment's title keeps off.
        // Polled: a late answer of the research redraws the window, and a legend read just as it is
        // replaced is detached (an empty computed style).
        await expect.poll(() => legend.evaluate((el) => getComputedStyle(el).marginBottom)).toBe('14px');

        // The switch: on by default; off hides the rows and the legend, on brings them back.
        const sw = w.locator('[data-pp-switch="history"]');
        await expect(sw).toHaveAttribute('aria-checked', 'true');
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        await expect(rows.first()).toBeHidden();
        await expect(legend).toBeHidden();
        await sw.click();
        await expect(rows.first()).toBeVisible();

        // The file: the history group offered with its count, the row and its link kept.
        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        await expect(dlg.locator('[data-ppx-group="history"]')).toBeChecked();
        await expect(dlg.locator('[data-ppx-row="history"] .ppx-count')).toHaveText('1');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        expect(html).toContain('Austro-Prussian War; fighting around Čapkov.');
        expect(html).toContain('href="https://example.org/war-1866" rel="noopener noreferrer" target="_blank"');
        expect(html).not.toContain('Vienna stock exchange crash');
        // No other external resource: http(s) only in links that open apart.
        expect(html).not.toMatch(/<link\b|<script\s+src|<iframe|\bsrc="https?:|url\(\s*['"]?https?:|@import/i);
        const urls = [...html.matchAll(/https?:\/\/[^"'\s<>)]+/g)].map(m => m[0]);
        const anchors = [...html.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)];
        for (const a of anchors) expect(a[0]).toContain('rel="noopener noreferrer"');
        expect(new Set(urls)).toEqual(new Set(anchors.map(a => a[1])));

        // Offline it loads without a single request, the history row in place.
        const offline = await browser.newContext();
        const requests: string[] = [];
        await offline.route('**/*', (route) => { requests.push(route.request().url()); return route.abort(); });
        const filePage = await offline.newPage();
        await filePage.setContent(html, { waitUntil: 'load' });
        await expect(filePage.locator('.pp-row--hist')).toContainText('Austro-Prussian War');
        await filePage.locator('[data-pp-switch="history"]').click();
        await expect(filePage.locator('.pp-row--hist')).toBeHidden();
        expect(requests).toEqual([]);
        await offline.close();

        // History off in the window when saving: the file starts with it off too (its switch brings it back).
        await sw.click();
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        await w.locator('.pp-save').click();
        const [offDownload] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const offCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
        const offPage = await offCtx.newPage();
        await offPage.setContent(readFileSync(await offDownload.path(), 'utf-8'), { waitUntil: 'load' });
        await expect(offPage.locator('[data-pp-switch="history"]')).toHaveAttribute('aria-checked', 'false');
        await expect(offPage.locator('.pp-row--hist')).toBeHidden();
        await offPage.locator('[data-pp-switch="history"]').click();
        await expect(offPage.locator('.pp-row--hist')).toContainText('Austro-Prussian War');
        await offCtx.close();
    });
});

test.describe('the life chart\'s labels never overlap (157 P1)', () => {
    /** Periods at the same time (several from 1866) and point events close together, all in Jan's Čapkov. */
    function denseHistory() {
        const ev = (id: string, from: number, to: number | undefined, kind: string, en: string) => ({
            id, from, ...(to !== undefined ? { to } : {}), kind, scope: 'region',
            text: { cs: en, en }, source: { title: 'Invented encyclopedia', url: `https://example.org/${id}`, checked: '2026-10-01' },
        });
        const events = [
            ev('P1', 1866, 1880, 'war', 'A long invented war'),
            ev('P2', 1866, 1905, 'state', 'An invented kingdom'),
            ev('P3', 1866, 1890, 'emigration', 'An invented emigration wave'),
            ev('P4', 1866, 1872, 'law', 'An invented land law'),
            ev('P5', 1866, 1869, 'epidemic', 'An invented fever'),
            ev('P6', 1880, 1895, 'economy', 'An invented slump'),
            ev('P7', 1881, 1900, 'census', 'Invented counts'),
            ...[1866, 1867, 1868, 1873, 1874, 1880, 1881, 1890, 1900, 1901, 1902].map((y, i) => ev(`E${i}`, y, undefined, ['war', 'disaster', 'economy', 'law', 'other'][i % 5], `Invented event of ${y}`)),
        ];
        return fakeHistory({ payload: { ...fakeHistory().payload, events, places: { 'Čapkov': { events: events.map(e => e.id) } }, hidden: [] } });
    }

    /** Pairs of label boxes of the shown chart that intersect (more than half a pixel). */
    const overlaps = (root: Locator) => root.evaluate((el) => {
        const sel = '.pp-ch-hbl, .pp-ch-hl, .pp-ch-pl, .pp-ch-ml, .pp-ch-lb, .pp-ch-tick, .pp-ch-hn';
        const boxes: { t: string; r: DOMRect }[] = [];
        for (const set of el.querySelectorAll<HTMLElement>('.pp-chart-set')) {
            if (!set.offsetParent && getComputedStyle(set).position !== 'fixed') continue;
            for (const n of set.querySelectorAll<HTMLElement>(sel)) {
                const r = n.getBoundingClientRect();
                if (r.width < 0.5 || r.height < 0.5 || !n.textContent?.trim() || getComputedStyle(n).visibility === 'hidden') continue;
                boxes.push({ t: `${n.className}:${n.textContent.trim()}`, r });
            }
        }
        const out: string[] = [];
        for (let i = 0; i < boxes.length; i++) {
            for (let j = i + 1; j < boxes.length; j++) {
                const a = boxes[i].r, b = boxes[j].r;
                const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
                const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
                if (w > 0.5 && h > 0.5) out.push(`${boxes[i].t} × ${boxes[j].t}`);
            }
        }
        return { count: boxes.length, out };
    });

    test('a dense history at 1440, 1024 and 390, in print and in the saved page', async ({ page, browser }) => {
        test.slow();
        const ged = historyGed();
        await fakeBridge(page, { features: HISTORY_FEATURES, history: denseHistory(), treeGed: ged, links: ['send', 'open', 'live', 'app', 'setup', 'experiment'] });
        await openResearch(page, { ged });
        await poll(page);
        const jan = await page.evaluate(() =>
            (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!.id);
        await page.evaluate((id) => window.Strom.UI.showPersonPage(id as never), jan);
        const w = win(page);
        await expect(w.locator('h1')).toContainText('Jan');
        const chart = w.locator('#pp-sec-timeline .pp-chart-host');
        await expect(chart.locator('.pp-ch-hbar')).toHaveCount(7);
        for (const width of [1440, 1024, 390]) {
            await page.setViewportSize({ width, height: 900 });
            // The chart follows the column's width (drawn again by its observer).
            await expect.poll(async () => (await overlaps(chart)).out, { message: `${width}` }).toEqual([]);
            // Labels found (the narrow chart shows fewer: no bar labels, glyph labels only on wide sets).
            expect((await overlaps(chart)).count, `${width}`).toBeGreaterThan(width > 640 ? 10 : 3);
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.evaluate(() => { window.print = () => {}; });
        await w.locator('.pp-print').click();
        await page.emulateMedia({ media: 'print' });
        await expect.poll(async () => (await overlaps(chart)).count, { message: 'print' }).toBeGreaterThan(10);
        await expect.poll(async () => (await overlaps(chart)).out, { message: 'print' }).toEqual([]);
        await page.emulateMedia({ media: 'screen' });

        await w.locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        for (const width of [1440, 1024, 390]) {
            const ctx = await browser.newContext({ viewport: { width, height: 900 } });
            const file = await ctx.newPage();
            await file.setContent(html, { waitUntil: 'load' });
            const host = file.locator('#pp-sec-timeline .pp-chart-host');
            expect((await overlaps(host)).out, `file ${width}`).toEqual([]);
            await file.emulateMedia({ media: 'print' });
            expect((await overlaps(host)).out, `file ${width} print`).toEqual([]);
            await ctx.close();
        }
    });
});

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the sheet’s button opens the page on the whole screen, nothing wider than the screen', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await card(page, 'Jan').click();
        const sheet = page.locator('.bottom-sheet-person');
        await expect(sheet).toBeVisible();
        const btn = sheet.locator('.bs-page-btn');
        await expect(btn).toHaveText('Person page ›');
        expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await btn.click();
        await expect(sheet).toHaveCount(0);
        const w = win(page);
        await expect(w.locator('h1')).toContainText('Jan Fisek');
        const box = (await w.locator('.modal--page').boundingBox())!;
        expect(box.x).toBe(0);
        expect(box.y).toBe(0);
        expect(Math.round(box.width)).toBe(390);
        expect(Math.round(box.height)).toBe(844);
        await expect(w.locator('.pp-mname')).toHaveText('Jan Fisek');
        await expect(w.locator('.pp-save')).toBeHidden();
        await expect(w.locator('.pp-share')).toBeVisible();
        const fits = await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
        // Save and Print in ⋯ on a phone.
        await w.locator('.pp-more').click();
        // The window's protection first (Jan's granddaughter is living, spec 151 §5).
        await expect(w.locator('.pp-menu-item:visible')).toHaveText(['Protecting living people · Initials ›', /^Family/, 'Save as HTML', 'Print', 'Edit person', 'Focus in tree', 'Give a family tree…']);
    });

    test('Ancestors (1031): the fan across the screen, 236 px (+ the band for ⛶), only ⛶, the tap line; a tap opens the ancestor', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await card(page, 'Jan').click();
        await page.locator('.bottom-sheet-person .bs-page-btn').click();
        const w = win(page);
        // The half circle of 1031 (Jan has children: two-way by default, 157 P1).
        await w.locator('#pp-sec-ancestors [data-pp-fan-shape="half"]').tap();
        await expect(w.locator('#pp-sec-ancestors svg.fan-svg')).toHaveAttribute('data-fan-shape', 'half');
        const fan = w.locator('#pp-sec-ancestors .pp-anc-fan');
        await fan.scrollIntoViewIfNeeded();
        const box = (await fan.boundingBox())!;
        // 236 px and the band for ⛶ under the fan's foot: the fan stays as wide as the screen (1101).
        const grow = await fan.evaluate(f => parseFloat(f.style.getPropertyValue('--fan-grow')) || 0);
        expect(grow).toBeGreaterThan(0);
        expect(grow).toBeLessThanOrEqual(30);
        expect(Math.round(box.height)).toBe(236 + grow);
        expect(Math.round(box.width)).toBe(390);
        await expect(fan.locator('[data-fan-zoom-act="fit"]')).toBeVisible();
        await expect(fan.locator('[data-fan-zoom-act="in"]')).toBeHidden();
        await expect(fan.locator('[data-fan-zoom-act="out"]')).toBeHidden();
        await expect(w.locator('#pp-sec-ancestors .pp-anc-tap')).toHaveText('Tapping an ancestor shows a menu with their page.');
        expect(await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        const mother = fan.locator('.fan-sector[data-fan-ahnentafel="3"] text').first();
        const mb = (await mother.boundingBox())!;
        await page.touchscreen.tap(mb.x + mb.width / 2, mb.y + mb.height / 2);
        // The tap's sheet (spec 158): who it is and their page.
        const sheet = page.locator('.fan-menu-sheet .bottom-sheet');
        await expect(sheet.locator('.bottom-sheet-menu-title')).toContainText('Anna Nova');
        await expect(sheet.locator('.bottom-sheet-item')).toHaveText(['Person page', 'Cancel']);
        await page.locator('#fan-menu-page').click();
        await expect(w.locator('h1')).toContainText('Anna Nova');
        await w.locator('.pp-back').click();
        await expect(w.locator('h1')).toContainText('Jan Fisek');
    });

    test('the fan (157 P1): two-way on a phone, the switch and the legend within the screen, ⛶ over no sector', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await card(page, 'Jan').click();
        await page.locator('.bottom-sheet-person .bs-page-btn').click();
        const w = win(page);
        const sec = w.locator('#pp-sec-ancestors');
        await expect(sec.locator('svg.fan-svg')).toHaveAttribute('data-fan-shape', 'two');
        await expect(sec.locator('.pp-anc-tap')).toHaveText('Tapping a person in the fan shows a menu with their page.');
        const fan = sec.locator('.pp-anc-fan');
        await fan.scrollIntoViewIfNeeded();
        await fan.locator('[data-fan-zoom-act="fit"]').tap();
        await page.waitForTimeout(400);
        expect(await underButtons(fan)).toEqual([]);
        expect(Math.round((await fan.boundingBox())!.width)).toBe(390);
        // Each segment of the switch is a touch target; nothing overflows the screen.
        for (const b of await sec.locator('.pp-fsw-b').all()) {
            const bb = (await b.boundingBox())!;
            expect(bb.height).toBeGreaterThanOrEqual(44);
            expect(bb.x).toBeGreaterThanOrEqual(0);
            expect(bb.x + bb.width).toBeLessThanOrEqual(390);
            expect(await b.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        }
        expect(await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        // A tap on a sector below: that person's page.
        const petr = fan.locator('.fan-sector[data-fan-person="petr"] text').first();
        const pb = (await petr.boundingBox())!;
        await page.touchscreen.tap(pb.x + pb.width / 2, pb.y + pb.height / 2);
        await page.locator('#fan-menu-page').click();
        await expect(w.locator('h1')).toContainText('Petr Fisek');
    });

    test('the header follows the window\'s size: Save on a phone, Save as HTML once wider, Save again when narrow', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        const jan = await page.evaluate(() =>
            (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === 'Jan')!.id);
        await page.evaluate((id) => window.Strom.UI.showPersonPage(id as never), jan);
        const w = win(page);
        await expect(w.locator('.pp-share')).toBeVisible();
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect(w.locator('.pp-share')).toBeHidden();
        await expect(w.locator('.pp-save')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect(w.locator('.pp-share')).toBeVisible();
        await expect(w.locator('.pp-save')).toBeHidden();
    });

    test('the family is a rail on a phone: the union, the partner and the children, the tree hidden', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        const rail = w.locator('.pp-rail');
        await expect(rail).toBeVisible();
        await expect(w.locator('.pp-ft')).toBeHidden();
        await expect(rail.locator('.pp-rail-lab').first()).toHaveText('⚭ 2 February 1888, Capkov');
        await expect(rail.locator('[data-pp-person="marie"]')).toBeVisible();
        await expect(rail.locator('[data-pp-person="petr"]')).toBeVisible();
        // A card is a 44 px target that opens the relative's page.
        expect((await rail.locator('[data-pp-person="marie"]').boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await rail.locator('[data-pp-person="marie"]').click();
        await expect(w.locator('h1')).toContainText('Marie Dvorakova');
        const fits = await w.locator('.pp-body').evaluate((el) => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
    });

    test('Save as HTML is a bottom sheet: a handle, the file name under the title, the buttons full width', async ({ page }) => {
        await openApp(page);
        await seedFisek(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('jan' as never));
        const w = win(page);
        await w.locator('.pp-more').click();
        await w.locator('[data-pp-menu="save"]').click();
        const sheet = page.locator('#person-page-export-modal .pp-export');
        await expect(sheet).toBeVisible();
        await expect(sheet.locator('.ppx-grab')).toBeVisible();
        await expect(sheet.locator('#ppx-file-sub')).toHaveText('jan-fisek-1860-1910.html');
        await expect(sheet.locator('.ppx-sub--who')).toBeHidden();
        await expect(sheet.locator('.ppx-sec--file')).toBeHidden();
        await expect(sheet.locator('.modal-header .close-btn')).toBeHidden();
        const box = (await sheet.boundingBox())!;
        expect(Math.round(box.width)).toBe(390);
        expect(Math.round(box.y + box.height)).toBe(844);
        const save = (await sheet.locator('[data-ppx="save"]').boundingBox())!;
        expect(save.width).toBeGreaterThan(300);
        expect(save.height).toBeGreaterThanOrEqual(48);
        const fits = await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
        // A tap beside the sheet closes it.
        await page.mouse.click(195, 40);
        await expect(sheet).toHaveCount(0);
    });
});

test.describe('Ancestors: the buttons cover no ancestor (1101)', () => {
    /** Four full generations above Jan (a complete half circle, nobody living): a1 = Jan, a2n the father, a2n+1 the mother. */
    async function seedPedigree(page: Page): Promise<void> {
        await page.evaluate(async () => {
            const persons: Record<string, unknown> = {};
            for (let n = 1; n < 32; n++) {
                const g = Math.floor(Math.log2(n));
                persons[`a${n}`] = {
                    id: `a${n}`, firstName: n % 2 === 0 || n === 1 ? 'Jan' : 'Anna', lastName: `Line${n}`,
                    gender: n === 1 || n % 2 === 0 ? 'male' : 'female', isPlaceholder: false,
                    parentIds: n < 16 ? [`a${2 * n}`, `a${2 * n + 1}`] : [], childIds: n > 1 ? [`a${n >> 1}`] : [], partnerships: [],
                    birthDate: String(1900 - 28 * g), deathDate: String(1960 - 28 * g),
                };
            }
            await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Pedigree');
            await window.Strom.TreeRenderer.setFocus('a1' as never);
        });
    }

    /** The sectors under the visible buttons (a grid of points over each, the gap around them too). */
    const sectorsUnderButtons = (root: Page) => root.locator('#pp-sec-ancestors .pp-anc-fan').evaluate((fan) => {
        const hits = new Set<string>();
        for (const btn of fan.querySelectorAll<HTMLElement>('.pp-anc-zoom, .pp-anc-zbtn')) {
            const r = btn.getBoundingClientRect();
            if (!r.width || getComputedStyle(btn).display === 'none') continue;
            for (let i = 0; i <= 12; i++) {
                for (let j = 0; j <= 6; j++) {
                    const x = r.left - 4 + (r.width + 8) * i / 12, y = r.top - 4 + (r.height + 8) * j / 6;
                    for (const el of document.elementsFromPoint(x, y)) {
                        const s = el.closest('.fan-sector');
                        if (s && fan.contains(s)) hits.add(s.getAttribute('data-fan-key') ?? '?');
                    }
                }
            }
        }
        return [...hits];
    });

    const sizes = [
        { width: 1440, height: 900, touch: false },
        { width: 1024, height: 768, touch: false },
        { width: 390, height: 844, touch: true },
        { width: 844, height: 390, touch: true },
    ];

    const open = async (page: Page) => {
        await openApp(page);
        await seedPedigree(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('a1' as never));
        const fan = win(page).locator('#pp-sec-ancestors .pp-anc-fan');
        await fan.scrollIntoViewIfNeeded();
        await expect(fan.locator('.fan-sector[data-fan-ahnentafel="31"]')).toHaveCount(1);
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await page.waitForTimeout(400);
    };

    for (const s of sizes) {
        test(`the window at ${s.width}×${s.height}: the whole fan keeps clear of ${s.touch ? '⛶' : '＋ − ⛶'}`, async ({ browser }) => {
            const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, hasTouch: s.touch, isMobile: s.touch });
            const page = await ctx.newPage();
            await open(page);
            expect(await sectorsUnderButtons(page)).toEqual([]);
            await ctx.close();
        });
    }

    test('the saved file: the whole fan keeps clear of the buttons at every width', async ({ page, browser }) => {
        test.slow();
        await page.setViewportSize({ width: 1280, height: 800 });
        await open(page);
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#person-page-export-modal');
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('[data-ppx="save"]').click()]);
        const html = readFileSync(await download.path(), 'utf-8');
        for (const s of sizes) {
            const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, hasTouch: s.touch, isMobile: s.touch });
            const file = await ctx.newPage();
            await file.setContent(html, { waitUntil: 'load' });
            const fan = file.locator('#pp-sec-ancestors .pp-anc-fan');
            await fan.scrollIntoViewIfNeeded();
            await file.waitForTimeout(300);
            expect(await sectorsUnderButtons(file), `${s.width}×${s.height}`).toEqual([]);
            await ctx.close();
        }
    });
});

test.describe('Ancestors: every ancestor carries a label (1101)', () => {
    /** Julvi's four generations (Ahnentafel numbers), a long double surname on her mother's line. */
    const PEDIGREE: Array<[number, string, string, string, string]> = [
        [1, 'Julvi', 'Vlenk', '1956', ''], [2, 'Peske', 'Vlenk', '1929', '2004'], [3, 'Kremi', 'Ulbernaskeldorer-Kroppwendt', '1931', '2019'],
        [4, 'Antvo', 'Vlenk', '1898', '1962'], [5, 'Marvi', 'Kesmar', '1902', '1979'],
        [6, 'Johalm', 'Ulbernaskeldorer-Kroppwendt', '1898', '1967'], [7, 'Marvi', 'Lumbauer', '1902', '1988'],
        [8, 'Jakvo', 'Vlenk', '1870', '1935'], [9, 'Elimabeth', 'Wulp', '1874', '1949'], [10, 'Paux', 'Kesmar', '1868', '1930'],
        [11, 'Johavna', 'Fiskorn', '1872', '1950'], [12, 'Georv', 'Ulbernaskeldorer-Kroppwendt', '1865', '1931'],
        [13, 'Katmarina', 'Vogra', '1870', '1944'], [14, 'Franx', 'Lumbauer', '1874', '1940'], [15, 'Thermsia', 'Hubna', '1876', '1950'],
        [16, 'Andrevs', 'Vlenk', '1841', '1903'], [17, 'Barbuna', 'Sautek', '1845', '1912'], [18, 'Matthulf', 'Wulp', '1846', '1915'],
        [19, 'Hedwyx', 'Raupenfold', '1850', '1921'], [20, 'Ferdivant', 'Kesmar', '1839', '1899'], [21, 'Ottrine', 'Wendolbrak', '1843', '1908'],
        [22, 'Konvar', 'Fiskorn', '1842', '1910'], [23, 'Genovuna', 'Rapk', '1847', '1913'],
        [24, 'Josvo', 'Ulbernaskeldorer-Kroppwendt', '1838', '1901'], [25, 'Kremi', 'Bauxe', '1840', '1905'],
        [26, 'Lorvex', 'Vogra', '1841', '1900'], [27, 'Magdurena', 'Brunnhoxer', '1845', '1910'],
        [28, 'Martox', 'Lumbauer', '1846', '1910'], [29, 'Rosalvu', 'Schwalk', '1849', '1920'],
        [30, 'Sebaskorn', 'Hubna', '1848', '1919'], [31, 'Ursolk', 'Henkstlor', '1851', '1925'],
    ];

    const open = async (page: Page) => {
        await openApp(page);
        await page.evaluate(async (rows) => {
            const persons: Record<string, unknown> = {};
            for (const [n, firstName, lastName, b, d] of rows) {
                persons[`a${n}`] = {
                    id: `a${n}`, firstName, lastName, gender: n === 1 || n % 2 === 1 ? 'female' : 'male', isPlaceholder: false,
                    parentIds: n < 16 ? [`a${2 * n}`, `a${2 * n + 1}`] : [], childIds: n > 1 ? [`a${n >> 1}`] : [], partnerships: [],
                    birthDate: b, ...(d ? { deathDate: d } : {}),
                };
            }
            await window.Strom.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Pedigree');
            await window.Strom.TreeRenderer.setFocus('a1' as never);
        }, PEDIGREE);
        // Julvi is living: her page under Full details (the window follows the protection, spec 151 §6).
        await fullDataWindows(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('a1' as never));
        const fan = win(page).locator('#pp-sec-ancestors .pp-anc-fan');
        await fan.scrollIntoViewIfNeeded();
        await expect(fan.locator('.fan-sector[data-fan-ahnentafel="31"]')).toHaveCount(1);
        await fan.locator('[data-fan-zoom-act="fit"]').click();
        await page.waitForTimeout(400);
        return fan;
    };

    /** The text of every ancestor's sector, by Ahnentafel number. */
    const labels = (fan: ReturnType<Page['locator']>) => fan.evaluate(f => Object.fromEntries(
        [...f.querySelectorAll<SVGGElement>('.fan-sector[data-fan-ahnentafel]')]
            .map(g => [g.dataset.fanAhnentafel!, [...g.querySelectorAll('text')].map(t => t.textContent).join(' ').trim()]),
    ));

    for (const s of [{ width: 1440, height: 900, touch: false }, { width: 390, height: 844, touch: true }]) {
        test(`at ${s.width}: no ancestor's sector is empty, a long double surname included`, async ({ browser }) => {
            const ctx = await browser.newContext({ viewport: { width: s.width, height: s.height }, hasTouch: s.touch, isMobile: s.touch });
            const page = await ctx.newPage();
            const got = await labels(await open(page));
            for (let n = 2; n < 32; n++) expect(got[String(n)], `#${n} ${PEDIGREE[n - 1][2]}`).toMatch(/\S/);
            // The mother's line is named: whole on a desktop; where the surname would be cut,
            // the given name with its initial and the years (1101, Milan 1 Nov).
            if (s.width > 640) {
                expect(got['3']).toContain('Ulbernas');
                expect(got['3']).toContain('Kroppwendt');
            } else {
                expect(got['3']).toBe('Kremi U. 1931–2019');
                expect(got['6']).toBe('Johalm U. 1898–1967');
            }
            await ctx.close();
        });
    }

    test('at 390 the parents and grandparents keep their names with the years (the fan keeps its size for ⛶)', async ({ browser }) => {
        const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
        const page = await ctx.newPage();
        const got = await labels(await open(page));
        expect(got['2']).toBe('Peske Vlenk 1929–2004');
        expect(got['4']).toBe('Antvo Vlenk 1898–1962');
        expect(got['5']).toBe('Marvi Kesmar 1902–1979');
        expect(got['7']).toBe('Marvi Lumbauer 1902–1988');
        await ctx.close();
    });
});
