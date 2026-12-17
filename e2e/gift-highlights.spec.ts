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
import { writeFileSync } from 'fs';
import { pathToFileURL } from 'url';
import { openApp, seedTree, cardAction, seedResearchPromoSeen, seedWhatsNewSeen, seedSetting } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');

/**
 * Quillon (the recipient) and his brother Wendrel (living, protected in a
 * gift for Quillon), their parents and grandparents (all dead). "Soldiers"
 * is for recipients; "Brothers" is a work list whose note names Wendrel.
 */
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
});

/**
 * A gift's app of the seeded tree with both lists chosen (in a gift every
 * carried list is for recipients) and the relations the package works out, saved as a file.
 */
async function giftApp(page: Page, path: string): Promise<void> {
    const html = await page.evaluate(async () => {
        const data = structuredClone(window.Strom.DataManager.getData());
        for (const l of data.personLists ?? []) if (l.alert) l.alert.gift = true;
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(data, {
            treeName: 'Varnholm family',
            giftAlerts: { relations: [{ person: 'c' as never, text: 'grandfather (Quillon)' }] },
        });
        return blob.text();
    });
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
    await page.goto(pathToFileURL(path).href);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

test.describe('The tour in a gift\'s app', () => {
    test('Recommended starts the tour: list, relation, notes, ← → Esc, the end back on the recipient', async ({ page, browser }, info) => {
        await family(page);
        const file = info.outputPath('gift-app.html');
        await giftApp(page, file);
        const app = await openFile(browser, file, { width: 1440, height: 900 });
        const focus = () => app.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
        await expect.poll(focus).toBe('q');
        await app.locator('#ua-rec-btn').click();
        const rec = app.locator('#ua-rec');
        await expect(rec.locator('.ua-rec-p', { hasText: 'Corvin' }).first().locator('.ua-rec-pr')).toHaveText('grandfather (Quillon)');
        await rec.locator('[data-rec="tour"]').click();
        const tour = app.locator('#ua-tour');
        await expect(tour).toBeVisible();
        await expect(rec).toHaveCount(0);
        // The lists as the panel orders them (Brothers, then Soldiers), inside a list its own order.
        await expect(tour.locator('.ua-tour-pos')).toHaveText('1 of 4');
        await expect(tour.locator('.ua-tour-list')).toHaveText('Brothers');
        await expect(tour.locator('.ua-tour-lnote')).toHaveText('Ask Wendrel Varnholm about the photos');
        await expect(tour.locator('.ua-tour-name')).toContainText('Wendrel Varnholm');
        await expect.poll(focus).toBe('w');
        await app.keyboard.press('ArrowRight');
        // Corvin is in both lists: once, with "also" and the relation, the note of the other list; the list's note only on its first person.
        await expect(tour.locator('.ua-tour-pos')).toHaveText('2 of 4');
        await expect(tour.locator('.ua-tour-name')).toContainText('Corvin Varnholm');
        await expect(tour.locator('.ua-tour-also')).toContainText('also');
        await expect(tour.locator('.ua-tour-rel')).toHaveText('grandfather (Quillon)');
        await expect(tour.locator('.ua-tour-note')).toHaveText(['Wounded at the front']);
        await expect(tour.locator('.ua-tour-lnote')).toHaveCount(0);
        await expect.poll(focus).toBe('c');
        await tour.locator('[data-tour="next"]').click();
        await expect(tour.locator('.ua-tour-list')).toHaveText('Soldiers 1914–1918');
        await expect(tour.locator('.ua-tour-lnote')).toHaveText('Served in the war');
        await expect(tour.locator('.ua-tour-name')).toContainText('Tamsel Varnholm');
        await tour.locator('[data-tour="next"]').click();
        await expect(tour.locator('.ua-tour-pos')).toHaveText('4 of 4');
        await expect(tour.locator('.ua-tour-name')).toContainText('Yselda Fennick');
        await expect(tour.locator('.ua-tour-note')).toHaveText(['Nursed the wounded']);
        await expect(tour.locator('[data-tour="next"]')).toHaveCount(0);
        await expect(tour.locator('button.primary[data-tour="end"]')).toHaveText('End tour');
        await expect(tour.locator('[data-tour="close"]')).toHaveText('Close');
        await app.keyboard.press('ArrowLeft');
        await expect(tour.locator('.ua-tour-pos')).toHaveText('3 of 4');
        await app.keyboard.press('Escape');
        await expect(tour).toHaveCount(0);
        await expect.poll(focus).toBe('q');
        await app.context().close();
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
        await app.context().close();
    });
});
