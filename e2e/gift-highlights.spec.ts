/**
 * The gift's highlights (spec 189 U4): step 4 of the gift guide chooses the
 * lists with a highlight (the lists for recipients ticked), step 6 sums up
 * what the package carries and what the protection left out of them (V6);
 * in a gift's app the panel "Recommended to look at" starts the tour: a
 * card per person with the list, the relation to the recipient (V3) and the
 * notes, ← → and Esc, the end back on the recipient. Invented names only;
 * the clock is fixed.
 */

import { test, expect, Page, Browser } from '@playwright/test';
import { readFileSync, writeFileSync } from 'fs';
import { inflateRawSync } from 'zlib';
import { pathToFileURL } from 'url';
import { openApp, seedTree, cardAction, seedResearchPromoSeen, seedWhatsNewSeen, seedSetting, seedBrowseStartSeen } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');

/**
 * Quillon (the recipient) and his brother Wendrel (living, protected in a
 * gift for Quillon), their parents and grandparents (all dead). "Soldiers"
 * is for recipients; "Brothers" is a work list whose note names Wendrel.
 */
/** The entries of a ZIP (stored or deflated), by path. */
function readZip(buf: Buffer): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    let eocd = buf.length - 22;
    while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    if (eocd < 0) throw new Error('not a ZIP');
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        const method = buf.readUInt16LE(at + 10);
        const csize = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(dataAt, dataAt + csize);
        out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
        at += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

async function family(page: Page): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await seedTree(page, {
        q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1950' },
        t: { firstName: 'Tamsel', lastName: 'Varnholm', parents: ['c', 'y'], partners: ['i'], birthDate: '1921', deathDate: '1990' },
        i: { firstName: 'Ilvara', lastName: 'Brannoc', gender: 'female', partners: ['t'], birthDate: '1925', deathDate: '2001' },
        c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1890', deathDate: '1950' },
        y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1894', deathDate: '1960' },
        w: { firstName: 'Wendrel', lastName: 'Varnholm', parents: ['t', 'i'], birthDate: '1953' },
    }, 'Varnholm', 'q');
    await page.evaluate(() => {
        const D = window.Strom.DataManager;
        const s = D.createPersonList({ name: 'Soldiers 1914–1918', dynamic: false, personIds: ['t', 'c', 'y'] as never[], sort: 'manual' })!;
        D.setPersonListAlert(s.id, { on: true, symbol: { t: 'emoji', v: '🎖️' }, note: 'Served in the war', where: { card: true, table: true }, gift: true });
        D.setPersonListNote(s.id, 'c' as never, 'Wounded at the front');
        D.setPersonListNote(s.id, 'y' as never, 'Nursed the wounded');
        const b = D.createPersonList({ name: 'Brothers', dynamic: false, personIds: ['w', 'c'] as never[], sort: 'manual' })!;
        D.setPersonListAlert(b.id, { on: true, symbol: { t: 'emoji', v: '⭐' }, note: 'Ask Wendrel Varnholm about the photos', where: { card: true, table: true }, gift: false });
    });
}

test.describe('Highlights in a gift', () => {
    test('step 4 chooses the lists (for recipients ticked), step 6 sums up what was left out', async ({ page }) => {
        await family(page);
        await cardAction(page, 'Quillon', 'gift-tree');
        const dialog = page.locator('#gift-modal');
        await expect(dialog).toHaveClass(/active/);
        await dialog.locator('#gift-nav [data-step="4"]').click();
        const rows = dialog.locator('.gift-ua .ua-gift-row');
        await expect(rows.locator('.ua-gift-lname')).toHaveText(['Soldiers 1914–1918', 'Brothers']);
        await expect(rows.nth(0).locator('input')).toBeChecked();
        await expect(rows.nth(1).locator('input')).not.toBeChecked();
        await expect(rows.nth(0).locator('.gift-pt-d')).toHaveText('For recipients · 3 of 3 people in the tree');
        await expect(rows.nth(1).locator('.gift-pt-d')).toHaveText('For work · 1 of 2 people in the tree, 1 protected living left out');
        await expect(rows.nth(0).locator('.gift-pt-s')).toHaveText('3 people');

        await dialog.locator('#gift-nav [data-step="6"]').click();
        const dd = dialog.locator('.gift-review-dl dd.ua-sum-line');
        await expect(dd).toContainText('3 people in 1 list: Soldiers 1914–1918');
        await expect(dd.locator('.ua-sum-skip')).toHaveCount(0);

        await dialog.locator('#gift-nav [data-step="4"]').click();
        await rows.nth(1).locator('input').check();
        await dialog.locator('#gift-nav [data-step="6"]').click();
        // Corvin is in both lists: three people.
        await expect(dd).toContainText('3 people in 2 lists: Soldiers 1914–1918, Brothers');
        await expect(dd.locator('.ua-sum-skip')).toContainText('Left out: 1 person – protected living (Brothers 1).');
        await expect(dd.locator('.ua-sum-skip')).toContainText('Note of list Brothers hidden – it names a protected living person.');
        await expect(dd.locator('[data-gk="alert-fix"]')).toHaveText('Fix in the list ›');
        expect(await dialog.evaluate(el => [...el.querySelectorAll<HTMLElement>('.gift-review-dl, .gift-ua')].every(x => x.scrollWidth <= x.clientWidth + 1))).toBe(true);
    });

    test('step 4: Up and Down order the chosen lists, the gift\'s app carries them in that order, the cover page links each to its tour (1221)', async ({ page }) => {
        test.setTimeout(90_000);
        await family(page);
        await cardAction(page, 'Quillon', 'gift-tree');
        const dialog = page.locator('#gift-modal');
        await expect(dialog).toHaveClass(/active/);
        await dialog.locator('#gift-nav [data-step="4"]').click();
        const rows = dialog.locator('.gift-ua .ua-gift-row');
        // One list chosen: nothing to order.
        await expect(dialog.locator('.gift-ua-move')).toHaveCount(0);
        await rows.nth(1).locator('input').check();
        // The chosen in their order (a newly ticked one at the end), Up disabled on the first, Down on the last.
        await expect(rows.locator('.ua-gift-lname')).toHaveText(['Soldiers 1914–1918', 'Brothers']);
        await expect(rows.nth(0).locator('[data-move="up"]')).toBeDisabled();
        await expect(rows.nth(1).locator('[data-move="down"]')).toBeDisabled();
        await expect(rows.nth(1).locator('[data-move="up"]')).toHaveAttribute('aria-label', 'Move the list Brothers up');
        await rows.nth(1).locator('[data-move="up"]').click();
        await expect(rows.locator('.ua-gift-lname')).toHaveText(['Brothers', 'Soldiers 1914–1918']);
        // The press orders, it does not untick; the focus stays on the moved list's button.
        await expect(rows.nth(0).locator('input')).toBeChecked();
        await expect(rows.nth(1).locator('input')).toBeChecked();
        await expect(rows.nth(0).locator('[data-move="up"]')).toBeDisabled();
        await expect(page.locator(':focus')).toHaveAttribute('data-list', /.+/);
        await dialog.locator('#gift-nav [data-step="6"]').click();
        await expect(dialog.locator('.gift-review-dl dd.ua-sum-line')).toContainText('in 2 lists: Brothers, Soldiers 1914–1918');

        const downloaded = page.waitForEvent('download', { timeout: 60_000 });
        await dialog.locator('#gift-next').click();
        const download = await downloaded;
        const zip = readZip(readFileSync((await download.path())!));
        const entry = (end: string): string => {
            const k = [...zip.keys()].find(p => p.endsWith(end));
            expect(k, end).toBeTruthy();
            return zip.get(k!)!.toString('utf8');
        };
        const app = entry('Family tree (app).html');
        const m = /window\.STROM_EMBEDDED_DATA = (\{[\s\S]*?\});<\/script>/.exec(app);
        expect(m).toBeTruthy();
        const lists = (JSON.parse(m![1]) as { data: { personLists?: { id: string; name: string }[] } }).data.personLists ?? [];
        expect(lists.map(l => l.name)).toEqual(['Brothers', 'Soldiers 1914–1918']);
        // The cover page: each list leads to its tour in the app.
        const cover = entry('Start here.html');
        for (const l of lists) expect(cover).toContain(`(app).html#tour=${encodeURIComponent(l.id)}`);
        expect(cover).toContain('Tour of this list in the app ›');
    });
});

/**
 * A gift's app of the seeded tree with both lists chosen (in a gift every
 * carried list is for recipients) and the relations the package works out, saved as a file.
 */
async function giftApp(page: Page, path: string, extra: { story?: boolean; longNote?: boolean; sender?: string; message?: string; treeName?: string } = {}): Promise<void> {
    const html = await page.evaluate(async (extra) => {
        const data = structuredClone(window.Strom.DataManager.getData());
        for (const l of data.personLists ?? []) if (l.alert) l.alert.gift = true;
        // Corvin's own story (the card's "Story"); Yselda's note long enough to fold (six lines).
        if (extra.story) data.persons['c' as never].story = { text: 'Corvin kept the ferry at Olmbrook for thirty years.', status: 'final' };
        if (extra.longNote) {
            const s = data.personLists!.find(l => l.name.startsWith('Soldiers'))!;
            s.personNotes = s.personNotes!.map(n => n.person === 'y'
                // A note keeps to 300 characters: its lines make it long.
                ? { ...n, note: 'Nursed the wounded at Brannock Ford.\nWrote the letters home for the men.\nKept every name in a green book.\n'
                    + 'Taught the village girls to read.\nHer letters went to six families.\nTwo of them still keep them.' }
                : n);
        }
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(data, {
            treeName: extra.treeName ?? 'Varnholm family',
            ...(extra.sender ? { senderName: extra.sender } : {}),
            ...(extra.message ? { senderMessage: extra.message } : {}),
            giftAlerts: { relations: [{ person: 'c' as never, text: 'grandfather (Quillon)' }] },
        });
        return blob.text();
    }, extra);
    expect(html).toContain('"giftAlerts"');
    writeFileSync(path, html);
}

async function openFile(browser: Browser, path: string, size: { width: number; height: number }): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size });
    const page = await ctx.newPage();
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    await seedBrowseStartSeen(page);
    await page.goto(pathToFileURL(path).href);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

test.describe('The tour in a gift\'s app', () => {
    test('Recommended starts the tour of all lists: list, relation, notes, ← → Esc, the end back on the recipient', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        const focus = () => app.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
        await expect.poll(focus).toBe('q');
        await app.locator('#ua-rec-btn').click();
        const rec = app.locator('#ua-rec');
        await expect(rec.locator('.ua-rec-p', { hasText: 'Corvin' }).first().locator('.ua-rec-pr')).toHaveText('grandfather (Quillon)');
        await expect(rec.locator('[data-rec="tour"]')).toHaveText('Tour of all · 4 ▶');
        await rec.locator('[data-rec="tour"]').click();
        const tour = app.locator('#ua-tour');
        await expect(tour).toBeVisible();
        await expect(rec).toHaveCount(0);
        // The lists in the giver's order (Soldiers, then Brothers), inside a list its own order, a person once.
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Soldiers 1914–1918');
        await expect(tour.locator('.ua-tour-lnote')).toHaveText('Served in the war');
        await expect(tour.locator('.ua-tour-name')).toContainText('Tamsel Varnholm');
        await expect.poll(focus).toBe('t');
        // The bar: a part per list, as long as its share (3 and 1).
        await expect(tour.locator('.ua-tour-progress > span')).toHaveCount(2);
        await app.keyboard.press('ArrowRight');
        // Corvin is in both lists: once, with "also" and the relation; the list's note only on its first person.
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await expect(tour.locator('.ua-tour-name')).toContainText('Corvin Varnholm');
        await expect(tour.locator('.ua-tour-also')).toContainText('also');
        await expect(tour.locator('.ua-tour-rel')).toHaveText('grandfather (Quillon)');
        await expect(tour.locator('.ua-tour-note')).toHaveText(['Wounded at the front']);
        await expect(tour.locator('.ua-tour-lnote')).toHaveCount(0);
        await expect.poll(focus).toBe('c');
        await tour.locator('[data-tour="next"]').click();
        await expect(tour.locator('.ua-tour-name')).toContainText('Yselda Fennick');
        await expect(tour.locator('.ua-tour-note')).toHaveText(['Nursed the wounded']);
        await tour.locator('[data-tour="next"]').click();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('4 of 4');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Brothers');
        await expect(tour.locator('.ua-tour-lnote')).toHaveText('Ask Wendrel Varnholm about the photos');
        await expect(tour.locator('.ua-tour-name')).toContainText('Wendrel Varnholm');
        await expect(tour.locator('[data-tour="next"]')).toHaveCount(0);
        await expect(tour.locator('button.primary[data-tour="end"]')).toHaveText('End tour');
        // The last step: one way out, the primary End tour (no Close beside it).
        await expect(tour.locator('[data-tour="end"]')).toHaveCount(1);
        await expect(tour.locator('[data-tour="close"]')).toHaveCount(0);
        await expect(tour.locator('[data-tour="end"]')).toBeFocused();
        await app.keyboard.press('ArrowLeft');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('3 of 4');
        await app.keyboard.press('Escape');
        await expect(tour).toHaveCount(0);
        await expect.poll(focus).toBe('q');
        await app.context().close();
    });

    test('a list\'s own tour from the panel\'s overview, the list\'s name ▾ chooses All lists (1221)', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        await app.locator('#ua-rec-btn').click();
        const rec = app.locator('#ua-rec');
        // Two lists: a row per list with its count and its tour.
        const ov = rec.locator('.ua-rec-ov .ua-rec-ov-r');
        await expect(ov.locator('.ua-rec-ov-name')).toHaveText(['Soldiers 1914–1918', 'Brothers']);
        await expect(ov.locator('.ua-rec-cnt')).toHaveText(['3', '2']);
        await expect(ov.nth(1).locator('[data-rec="list"]')).toHaveAttribute('aria-label', 'Tour of the list Brothers, 2 people');
        await ov.nth(1).locator('[data-rec="list"]').click();
        const tour = app.locator('#ua-tour');
        await expect(tour).toBeVisible();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 2');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Brothers');
        await expect(tour.locator('.ua-tour-name')).toContainText('Wendrel Varnholm');
        await expect(tour.locator('.ua-tour-progress > span')).toHaveCount(1);
        await tour.locator('[data-tour="next"]').click();
        // Corvin in the list's own tour: "also" names Soldiers.
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 2');
        await expect(tour.locator('.ua-tour-also')).toContainText('also');

        // The list's name ▾: the menu of the ranges, the chosen one marked.
        const scope = tour.locator('[data-tour="scope"]');
        await expect(scope).toHaveAttribute('aria-expanded', 'false');
        await scope.click();
        const menu = app.locator('#ua-scope-menu');
        await expect(menu).toBeVisible();
        await expect(scope).toHaveAttribute('aria-expanded', 'true');
        const items = menu.locator('[role="menuitemradio"]');
        await expect(items).toHaveCount(3);
        await expect(items.nth(0)).toContainText('All lists · 4');
        await expect(items.nth(2)).toHaveAttribute('aria-checked', 'true');
        await expect(items.nth(2)).toBeFocused();
        // Esc closes the menu only; the tour stays, the focus on the name.
        await app.keyboard.press('Escape');
        await expect(menu).toHaveCount(0);
        await expect(tour).toBeVisible();
        await expect(scope).toBeFocused();
        await app.keyboard.press('Enter');
        await expect(menu).toBeVisible();
        await app.keyboard.press('Home');
        await expect(items.nth(0)).toBeFocused();
        await app.keyboard.press('Enter');
        await expect(menu).toHaveCount(0);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Soldiers 1914–1918');
        await expect(tour.locator('.ua-tour-progress > span')).toHaveCount(2);
        await expect(tour.locator('[data-tour="scope"]')).toBeFocused();
        expect(await tour.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        await app.context().close();
    });

    test('#tour=<list> in the address starts that list\'s tour and leaves the address (1221)', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const id = await page.evaluate(() => window.Strom.DataManager.getData().personLists!.find(l => l.name === 'Brothers')!.id);
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const app = await ctx.newPage();
        await seedResearchPromoSeen(app);
        await seedWhatsNewSeen(app);
        await seedSetting(app, 'fileCopyReminders', false);
        await seedSetting(app, 'onThisDay', false);
        await app.goto(`${pathToFileURL(file).href}#tour=${encodeURIComponent(id)}`);
        const tour = app.locator('#ua-tour');
        await expect(tour).toBeVisible();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 2');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Brothers');
        await expect.poll(() => app.evaluate(() => location.hash)).toBe('');
        await ctx.close();
    });

    test('a phone: the tour card above the bottom bar, buttons 44 px, nothing overflows', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFile(browser, file, { width: 390, height: 844 });
        await app.evaluate(() => window.Strom.UI.startAlertTour());
        const tour = app.locator('#ua-tour');
        await expect(tour).toBeVisible();
        const box = await tour.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(7);
        expect(box!.x + box!.width).toBeLessThanOrEqual(383);
        const h = await tour.locator('[data-tour="next"]').evaluate(el => el.getBoundingClientRect().height);
        expect(h).toBeGreaterThanOrEqual(44);
        expect(await tour.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        // The list's name ▾ on a phone: a sheet from below with the ranges as radio rows (1221).
        const scope = tour.locator('[data-tour="scope"]');
        await expect(scope).toHaveAttribute('aria-haspopup', 'dialog');
        await scope.click();
        const rows = app.locator('.ua-scope-sheet [role="radio"]');
        await expect(rows).toHaveCount(3);
        await expect(rows.nth(0)).toHaveAttribute('aria-checked', 'true');
        await rows.nth(2).click();
        await expect(rows).toHaveCount(0);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 2');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Brothers');
        await app.context().close();
    });
});

test.describe('The tour\'s card (1221 §2–§4)', () => {
    test('Story from the card hides the card; Esc back on the same step with the focus on Story, Esc again ends; Recommended continues; the end forgets', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { story: true });
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        await app.locator('#ua-rec-btn').click();
        await app.locator('#ua-rec [data-rec="tour"]').click();
        const tour = app.locator('#ua-tour');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        // Tamsel has no story: Open person only.
        await expect(tour.locator('.ua-tour-acts button')).toHaveText(['Open person']);
        await app.keyboard.press('PageDown');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await expect(tour.locator('.ua-tour-acts button')).toHaveText(['Open person', 'Story']);
        await tour.locator('[data-tour="story"]').click();
        const story = app.locator('#person-story-modal');
        await expect(story).toBeVisible();
        await expect(tour).toBeHidden();
        await expect(tour).toHaveAttribute('inert', '');
        // The keys are the window's meanwhile.
        await app.keyboard.press('ArrowRight');
        await app.keyboard.press('Escape');
        await expect(story).toHaveCount(0);
        await expect(tour).toBeVisible();
        await expect(tour).not.toHaveAttribute('inert', '');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await expect(tour.locator('[data-tour="story"]')).toBeFocused();
        await app.keyboard.press('Escape');
        await expect(tour).toHaveCount(0);

        // The panel offers where the tour stopped.
        await app.locator('#ua-rec-btn').click();
        const rec = app.locator('#ua-rec');
        await expect(rec.locator('.ua-rec-resume')).toHaveText('Last time up to person 2.');
        await expect(rec.locator('[data-rec="resume"]')).toHaveText('Continue from 2 ▶');
        await expect(rec.locator('[data-rec="restart"]')).toHaveText('From the start');
        await expect(rec.locator('[data-rec="tour"]')).toHaveCount(0);
        await rec.locator('[data-rec="resume"]').click();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await expect(tour.locator('.ua-tour-resume')).toBeHidden();
        // Home / End: the range's first and last person; ← from the start goes nowhere.
        await app.keyboard.press('End');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('4 of 4');
        await expect(tour.locator('.ua-tour-bar button')).toHaveText(['‹ Previous', 'End tour']);
        await app.keyboard.press('Home');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        await expect(tour.locator('[data-tour="prev"]')).toBeDisabled();
        await expect(tour.locator('[data-tour="next"]')).toBeFocused();
        await app.keyboard.press('PageUp');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        // End tour at the last person: the place is done with.
        await app.keyboard.press('End');
        await tour.locator('[data-tour="end"]').click();
        await expect(tour).toHaveCount(0);
        await app.locator('#ua-rec-btn').click();
        await expect(rec.locator('.ua-rec-resume')).toHaveCount(0);
        await expect(rec.locator('[data-rec="tour"]')).toHaveText('Tour of all · 4 ▶');
        await app.context().close();
    });

    test('the card offers a list\'s saved place, makes itself small, folds a long note; the panel\'s person moves the tour', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { longNote: true });
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        const id = await app.evaluate(() => window.Strom.DataManager.getData().personLists!.find(l => l.name.startsWith('Soldiers'))!.id);
        await app.evaluate((id) => window.Strom.UI.startAlertTour({ scope: id }), id);
        const tour = app.locator('#ua-tour');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 3');
        await app.keyboard.press('ArrowRight');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 3');
        await app.keyboard.press('Escape');
        await expect(tour).toHaveCount(0);
        // Started again from the list's first person: the card offers the saved place until the first step.
        await app.evaluate((id) => window.Strom.UI.startAlertTour({ scope: id }), id);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 3');
        await expect(tour.locator('.ua-tour-resume')).toHaveText('Last time up to person 2. Continue from 2');
        await tour.locator('[data-tour="resume"]').click();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 3');
        await expect(tour.locator('.ua-tour-resume')).toBeHidden();

        // Yselda's long note: folded to 4 lines with "Whole note".
        await app.keyboard.press('ArrowRight');
        await expect(tour.locator('.ua-tour-name')).toContainText('Yselda Fennick');
        const notes = tour.locator('.ua-tour-notes');
        await expect(notes).toHaveClass(/is-folded/);
        const more = tour.locator('[data-tour="more"]');
        await expect(more).toHaveText('Whole note');
        await expect(more).toHaveAttribute('aria-expanded', 'false');
        const folded = await notes.evaluate(el => el.clientHeight);
        await more.click();
        await expect(notes).not.toHaveClass(/is-folded/);
        await expect(more).toHaveText('Shorter');
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        expect(await notes.evaluate(el => el.clientHeight)).toBeGreaterThan(folded);
        // The card's height holds: only the person's part scrolls.
        const h = await tour.evaluate(el => el.getBoundingClientRect().height);
        expect(h).toBeLessThanOrEqual(Math.min(900 * 0.46, 420) + 1);

        // Smaller: one row with ‹ › and ⌃, the focus stays on it; until larger again.
        const min = tour.locator('[data-tour="min"]');
        await expect(min).toHaveAttribute('aria-label', 'Smaller card');
        await min.click();
        await expect(tour).toHaveClass(/is-min/);
        await expect(min).toHaveAttribute('aria-expanded', 'false');
        await expect(min).toHaveAttribute('aria-label', 'Larger card');
        await expect(min).toBeFocused();
        await expect(tour.locator('.ua-tour-live')).toHaveText('· Yselda Fennick');
        await expect(tour.locator('.ua-tour-acts')).toBeHidden();
        const row = await tour.boundingBox();
        expect(row!.height).toBeLessThan(60);
        await tour.locator('[data-tour="prev"]').click();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 3');
        await expect(tour.locator('.ua-tour-live')).toHaveText('· Corvin Varnholm');
        await expect(tour.locator('[data-tour="prev"]')).toBeFocused();
        await min.click();
        await expect(tour).not.toHaveClass(/is-min/);
        await expect(min).toBeFocused();

        // A person of the panel Recommended outside the range (Wendrel, Brothers only): the tour of all lists, on them.
        await app.locator('#ua-rec-btn').click();
        await app.locator('#ua-rec .ua-rec-p', { hasText: 'Wendrel' }).click();
        await expect(app.locator('#ua-rec')).toHaveCount(0);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('4 of 4');
        await expect(tour.locator('.ua-tour-name')).toContainText('Wendrel Varnholm');
        expect(await app.evaluate(() => window.Strom.UI.alertTourRange())).toBe('all');
        await app.context().close();
    });

    test('a phone: the card at most 40vh, the bar in one row (End · ‹ · Next ›), a swipe steps, ⭐ in the toolbar', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { story: true, longNote: true });
        const app = await openFile(browser, file, { width: 390, height: 844 });
        const star = app.locator('#ua-rec-btn');
        await expect(star).toBeVisible();
        expect((await star.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await expect(star).toHaveAttribute('aria-label', /4/);
        await app.evaluate(() => window.Strom.UI.startAlertTour());
        const tour = app.locator('#ua-tour');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        await expect(tour.locator('[data-tour="min"]')).toHaveCount(0);
        const end = tour.locator('[data-tour="end"]');
        await expect(end).toHaveText('End');
        await expect(end).toHaveAttribute('aria-label', 'End tour');
        await expect(tour.locator('[data-tour="prev"]')).toHaveText('‹');
        const tops = await tour.locator('.ua-tour-bar button').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
        expect(tops).toHaveLength(3);
        expect(new Set(tops).size).toBe(1);
        // A swipe to the left: the next person; to the right: back.
        const swipe = (dx: number) => tour.evaluate((el, dx) => {
            const at = el.querySelector('.ua-tour-name')!.getBoundingClientRect();
            const o = { pointerType: 'touch', pointerId: 7, bubbles: true, clientY: at.top + 5 };
            el.querySelector('.ua-tour-name')!.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: 200 }));
            el.querySelector('.ua-tour-name')!.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: 200 + dx }));
        }, dx);
        await swipe(-80);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await swipe(30);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await swipe(80);
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        // Yselda: the long note folded to 2 lines, the card within 40vh, nothing overflows.
        await app.evaluate(() => window.Strom.UI.alertTourGo(2));
        await expect(tour.locator('.ua-tour-name')).toContainText('Yselda Fennick');
        await expect(tour.locator('.ua-tour-notes')).toHaveClass(/is-folded/);
        const box = (await tour.boundingBox())!;
        expect(box.height).toBeLessThanOrEqual(844 * 0.4 + 1);
        expect(await tour.evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('.ua-tour-bar, .ua-tour-top, .ua-tour-acts')]
            .every(x => x.scrollWidth <= x.clientWidth + 1))).toBe(true);
        const bar = await app.locator('.bottom-bar').boundingBox();
        expect(box.y + box.height).toBeLessThanOrEqual(bar!.y + 1);
        // The last step: no End on the left, the primary End tour.
        await app.evaluate(() => window.Strom.UI.alertTourGo(5));
        await expect(tour.locator('.ua-tour-pos')).toHaveText('4 of 4');
        await expect(tour.locator('.ua-tour-bar button')).toHaveText(['‹', 'End tour']);
        await app.context().close();
    });

    test('a tablet: the card above the bottom bar; a phone held sideways: under the toolbar on the right', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFile(browser, file, { width: 1024, height: 768 });
        await app.evaluate(() => window.Strom.UI.startAlertTour());
        const tour = app.locator('#ua-tour');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        const box = (await tour.boundingBox())!;
        const bar = (await app.locator('.bottom-bar').boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(bar.y + 1);
        expect(box.width).toBeLessThanOrEqual(561);
        await app.setViewportSize({ width: 844, height: 390 });
        await expect.poll(() => tour.evaluate(el => Math.round(el.getBoundingClientRect().width))).toBe(320);
        const side = (await tour.boundingBox())!;
        const top = (await app.locator('.toolbar').boundingBox())!;
        expect(side.y).toBeGreaterThanOrEqual(top.y + top.height - 1);
        await expect(tour.locator('[data-tour="end"]')).toHaveText('End');
        const tops = await tour.locator('.ua-tour-bar button').evaluateAll(els => els.map(el => Math.round(el.getBoundingClientRect().top)));
        expect(new Set(tops).size).toBe(1);
        await app.context().close();
    });
});

/** The gift's app opened as the recipient opens it: the start not seen yet in this browser. */
async function openFresh(browser: Browser, url: string, size = { width: 1440, height: 900 }, touch = false): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size, ...(touch ? { hasTouch: true, isMobile: false } : {}) });
    const page = await ctx.newPage();
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    await page.goto(url);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

const startKeys = (page: Page): Promise<string[]> => page.evaluate(() =>
    [...new Set([localStorage, sessionStorage].flatMap(s => Object.keys(s)))].filter(k => k.startsWith('strom.browseStart.')));

test.describe('The recipient\'s start (1221 §1–§2)', () => {
    test('the first opening shows the start (1440: nothing overflows, Browse without scrolling); Browse closes it and lights ⭐, a reload does not show it', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFresh(browser, pathToFileURL(file).href);
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).toHaveClass(/\bactive\b/);
        const box = modal.locator('.modal.sw-start');
        await expect(box).toBeVisible();
        await expect(app.locator('#share-welcome-title')).toHaveText('Varnholm family');
        await expect(box.locator('.sw-body [data-sw="timeline"]')).toBeVisible();
        // Filled once the first drawing has the recipient in focus: the fan of his ancestors and how the tree reads.
        await expect(box.locator('.sw-body [data-sw="fan"]')).toBeVisible();
        await expect(box.locator('.sw-body .sw-sec', { hasText: 'How the tree reads' })).toBeVisible();
        await expect(box.locator('.sw-body .sw-txt')).toContainText('Quillon');
        // The recommended lists' tours stay secondary: Browse is the one main button.
        await expect(box.locator('.sw-body .ua-rec-tour')).toHaveClass(/\bsecondary\b/);
        const browse = app.locator('#share-welcome-close');
        await expect(browse).toHaveText('Browse');
        await expect(browse).toHaveClass(/\bprimary\b/);
        await expect(app.locator('#share-welcome-edit')).toBeHidden();
        await expect(app.locator('#share-welcome-x')).toBeHidden();
        const b = (await browse.boundingBox())!;
        expect(b.y + b.height).toBeLessThanOrEqual(900);
        expect(await box.evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('*')]
            .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'hidden' && e.clientWidth > 0)
            .map(e => e.className))).toEqual([]);
        expect(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        // ⭐ waits for the start.
        await expect(app.locator('#ua-rec-btn')).not.toHaveClass(/\bis-hl\b/);

        await browse.click();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await expect(app.locator('#ua-rec-btn')).toHaveClass(/\bis-hl\b/);
        expect((await startKeys(app)).length).toBe(1);
        // On file:// Chromium keeps it in localStorage (not only for the session).
        expect(await app.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('strom.browseStart.')).length)).toBe(1);

        await app.reload();
        await expect(app.locator('.person-card').first()).toBeVisible();
        await expect(app.locator('#ua-rec-btn')).toBeVisible();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        // Nor when the browser lost the localStorage write over the reload (Chromium on CI did).
        await app.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('strom.browseStart.')).forEach(k => localStorage.removeItem(k)));
        await app.reload();
        await expect(app.locator('.person-card').first()).toBeVisible();
        await expect(app.locator('#ua-rec-btn')).toBeVisible();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await app.context().close();
    });

    test('"View ›" at the timeline closes the start and switches to the timeline', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFresh(browser, pathToFileURL(file).href);
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).toHaveClass(/\bactive\b/);
        await modal.locator('.sw-body [data-sw="timeline"]').click();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await expect.poll(() => app.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('timeline');
        await expect(app.locator('#timeline-container .timeline-bar').first()).toBeVisible();
        expect((await startKeys(app)).length).toBe(1);
        await app.context().close();
    });

    test('#tour=<list> opens the tour without the start and keeps it unseen; an unknown list opens as without the hash', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const url = pathToFileURL(file).href;
        const app = await openFresh(browser, `${url}#tour=all`);
        await expect(app.locator('#ua-tour')).toBeVisible();
        await expect(app.locator('#share-welcome-modal')).not.toHaveClass(/\bactive\b/);
        expect(await startKeys(app)).toEqual([]);
        // The same browser later without the hash: the start still comes.
        await app.goto(url);
        await expect(app.locator('.person-card').first()).toBeVisible();
        await expect(app.locator('#share-welcome-modal')).toHaveClass(/\bactive\b/);
        await app.context().close();

        const other = await openFresh(browser, `${url}#tour=no-such-list`);
        await expect(other.locator('#share-welcome-modal')).toHaveClass(/\bactive\b/);
        await expect(other.locator('#ua-tour')).toHaveCount(0);
        await other.context().close();
    });
});

const MESSAGE = 'Dear Quillon, here is the whole family as I put it together over the winters. The ferry at Olmbrook, '
    + 'the soldiers of 1914 and the letters Yselda kept are all in it; the tour shows them one by one. '
    + 'Grandfather Corvin would have liked to see it like this, with every name in its place.';

/** Elements of the start wider than their box (a scrolling or clipping one is fine). */
const overflowing = (box: import('@playwright/test').Locator): Promise<string[]> => box.evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('*')]
    .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'hidden' && e.clientWidth > 0 && e.getClientRects().length > 0)
    .map(e => e.className || e.tagName));

test.describe('The recipient\'s start from the menu, on a phone and a tablet (1221 §3–§4)', () => {
    test('a gift: ⋯ "Introduction and message" first opens the start with Close and ×, Esc gives the keyboard back to ⋯; the eye\'s bubble too', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { sender: 'Aunt Mirel', message: MESSAGE });
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).not.toHaveClass(/\bactive\b/);

        await app.locator('.actions-menu-btn').click();
        const menu = app.locator('#actions-menu-dropdown');
        await expect(menu).toHaveClass(/\bactive\b/);
        const row = app.locator('#actions-intro-row');
        await expect(row).toHaveText('Introduction and message');
        // The first row the menu shows (the storage row aside).
        const first = await menu.evaluate(el => [...el.querySelectorAll<HTMLElement>(':scope > .tree-switcher-action')]
            .filter(r => r.getClientRects().length > 0 && r.id !== 'actions-storage-row')[0]?.id);
        expect(first).toBe('actions-intro-row');
        await expect(app.locator('#actions-intro-divider')).toBeVisible();
        await row.click();
        await expect(modal).toHaveClass(/\bactive\b/);
        const close = app.locator('#share-welcome-close');
        await expect(close).toHaveText('Close');
        await expect(close).toBeFocused();
        await expect(app.locator('#share-welcome-x')).toBeVisible();
        await expect(app.locator('#share-welcome-edit')).toBeHidden();
        await expect(app.locator('#share-welcome-title')).toContainText('Aunt Mirel');
        await expect(app.locator('#share-welcome-message')).toContainText('Dear Quillon');
        // A desktop: the message whole, no "Whole message".
        await expect(app.locator('#share-welcome-more')).toBeHidden();
        await app.keyboard.press('Escape');
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await expect(app.locator('.actions-menu-btn')).toBeFocused();

        // The eye's bubble: under Edit, the same start; × closes, the keyboard back on the eye.
        await app.locator('#vw-state-btn').click();
        const bubbleRow = app.locator('#sample-why .vw-why-intro');
        await expect(bubbleRow).toHaveText('Introduction and message');
        await bubbleRow.click();
        await expect(modal).toHaveClass(/\bactive\b/);
        await expect(close).toHaveText('Close');
        await app.locator('#share-welcome-x').click();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await expect(app.locator('#vw-state-btn')).toBeFocused();
        await app.context().close();
    });

    test('a phone 390×844: the start on the whole screen, the foot always seen, the message folded with "Whole message"; More has the row with Recommended', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { sender: 'Aunt Mirel', message: MESSAGE });
        const app = await openFresh(browser, pathToFileURL(file).href, { width: 390, height: 844 });
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).toHaveClass(/\bactive\b/);
        const box = modal.locator('.modal.sw-start');
        await expect(box.locator('.sw-body [data-sw="fan"]')).toBeVisible();
        const b = (await box.boundingBox())!;
        expect([Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)]).toEqual([0, 0, 390, 844]);
        // The buttons side by side at the bottom, 44 px; under them where changes stay.
        const edit = app.locator('#share-welcome-edit');
        const browse = app.locator('#share-welcome-close');
        const eb = (await edit.boundingBox())!;
        const bb = (await browse.boundingBox())!;
        expect(Math.round(eb.y)).toBe(Math.round(bb.y));
        expect(eb.height).toBeGreaterThanOrEqual(44);
        expect(eb.x + eb.width).toBeLessThanOrEqual(bb.x);
        await expect(app.locator('#share-welcome-local .sw-ph')).toHaveText('Changes stay in this browser only.');
        await expect(app.locator('#share-welcome-local .sw-wide')).toBeHidden();
        // The message folded, "Whole message" unfolds it in place.
        const msg = app.locator('#share-welcome-message');
        const folded = await msg.evaluate(el => el.clientHeight);
        const more = app.locator('#share-welcome-more');
        await expect(more).toBeVisible();
        await expect(more).toHaveText('Whole message');
        expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await more.click();
        await expect(more).toBeHidden();
        await expect(more).toHaveAttribute('aria-expanded', 'true');
        expect(await msg.evaluate(el => el.clientHeight)).toBeGreaterThan(folded);
        expect(await overflowing(box)).toEqual([]);
        expect(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        // The head scrolls with the body; at the end how the tree moves and where this start is; the foot stays.
        await box.evaluate(el => { el.scrollTop = el.scrollHeight; });
        const note = box.locator('.sw-ph-note');
        await expect(note).toBeVisible();
        await expect(note).toContainText('this introduction is in More again');
        expect((await app.locator('#share-welcome-title').boundingBox())!.y).toBeLessThan(0);
        const after = (await browse.boundingBox())!;
        expect(after.y + after.height).toBeLessThanOrEqual(844);
        // Browse; then More: "Introduction and message" above "Recommended" in one block, it opens the start again.
        await browse.click();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await app.locator('#bb-view-more').click();
        const sheet = app.locator('.bottom-sheet-more');
        await expect(sheet).toBeVisible();
        const intro = sheet.locator('#sheet-intro');
        await expect(intro).toHaveText('Introduction and message');
        expect(await sheet.evaluate(el => {
            const a = el.querySelector('#sheet-intro')!;
            const r = el.querySelector('#sheet-ua-rec')!;
            return !!r && a.parentElement === r.parentElement && a.nextElementSibling === r;
        })).toBe(true);
        await intro.click();
        await expect(modal).toHaveClass(/\bactive\b/);
        await expect(browse).toHaveText('Close');
        await expect(edit).toBeHidden();
        await expect(app.locator('#share-welcome-local .sw-ph')).toContainText('under the eye');
        // Back closes it as Close does.
        await app.goBack();
        await expect(modal).not.toHaveClass(/\bactive\b/);
        await expect(app.locator('.person-card').first()).toBeVisible();
        await app.context().close();
    });

    test('a phone held sideways 844×390: two columns scrolling on their own, the foot in one row', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file, { sender: 'Aunt Mirel', message: MESSAGE });
        const app = await openFresh(browser, pathToFileURL(file).href, { width: 844, height: 390 });
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).toHaveClass(/\bactive\b/);
        const box = modal.locator('.modal.sw-start');
        await expect(box.locator('.sw-body [data-sw="fan"]')).toBeVisible();
        const head = (await box.locator('.sw-head').boundingBox())!;
        const body = (await box.locator('.sw-body').boundingBox())!;
        expect(Math.round(head.width)).toBe(360);
        expect(head.x + head.width).toBeLessThanOrEqual(body.x + 1);
        expect(Math.abs(head.y - body.y)).toBeLessThan(2);
        // Recommended's tour on the left, its lists not repeated on the right.
        await expect(box.locator('#share-welcome-head-rec .ua-rec-tour')).toBeVisible();
        await expect(box.locator('.sw-body .sw-rec')).toBeHidden();
        await expect(app.locator('#share-welcome-more')).toBeVisible();
        // Each column scrolls on its own.
        const scrolls = await box.evaluate(el => ['.sw-head', '.sw-body'].map(sel => {
            const c = el.querySelector<HTMLElement>(sel)!;
            return getComputedStyle(c).overflowY;
        }));
        expect(scrolls).toEqual(['auto', 'auto']);
        await box.locator('.sw-body').evaluate(el => { el.scrollTop = el.scrollHeight; });
        expect((await box.locator('.sw-head').boundingBox())!.y).toBeLessThan(2);
        // The foot: where changes stay on the left, the buttons on the right, one row.
        const quiet = (await app.locator('#share-welcome-local').boundingBox())!;
        const btn = (await app.locator('#share-welcome-close').boundingBox())!;
        expect(quiet.x + quiet.width).toBeLessThanOrEqual(btn.x);
        expect(btn.y + btn.height).toBeLessThanOrEqual(390);
        expect(await overflowing(box)).toEqual([]);
        await app.context().close();
    });

    test('a tablet 1024×768 with touch: the window as on a computer, the texts for a finger, 44 px targets', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFresh(browser, pathToFileURL(file).href, { width: 1024, height: 768 }, true);
        const modal = app.locator('#share-welcome-modal');
        await expect(modal).toHaveClass(/\bactive\b/);
        const box = modal.locator('.modal.sw-start');
        await expect(box.locator('.sw-body [data-sw="fan"]')).toBeVisible();
        const b = (await box.boundingBox())!;
        expect(b.width).toBeLessThanOrEqual(1024 * 0.94 + 1);
        expect(b.width).toBeGreaterThan(760);
        expect(b.y).toBeGreaterThan(0);
        await expect(box.locator('.sw-body')).toContainText('A tap on a person');
        await expect(app.locator('#share-welcome-local .sw-wide')).toContainText('with a finger');
        for (const sel of ['.sw-body [data-sw="timeline"]', '#share-welcome-close']) {
            expect((await box.locator(sel).boundingBox())!.height).toBeGreaterThanOrEqual(44);
        }
        expect(await box.locator('.sw-body').evaluate(el => getComputedStyle(el).overflowY)).toBe('auto');
        expect(await overflowing(box)).toEqual([]);
        await app.context().close();
    });
});
