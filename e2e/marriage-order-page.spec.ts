import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, card, importAsNewTree } from './helpers.js';

/**
 * The order of marriages from the person page and the tree check (spec 152
 * §2, §4): "Order of marriages…" in the Family section opens a small dialog
 * over the page (its own order until Save, one step back, the page and the
 * tree drawn anew; Esc and × = Cancel); no link with one union or for a
 * locked person; the tree check's group of an order set by hand against the
 * dates, its "Relationships…" opening the person's Relationships, and the
 * saved report naming it without buttons. Josef Ostružina with three wives —
 * data order 1908, undated, 1866. Invented data.
 */

interface Opts { manual?: string[]; locked?: boolean; single?: boolean; long?: boolean }

async function setup(page: Page, opts: Opts = {}): Promise<void> {
    await page.clock.setFixedTime(new Date('2026-11-28T10:42:00'));
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    const p = (id: string, extra: Record<string, unknown>) => ({
        id, gender: 'female', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra,
    });
    const unions = opts.single ? ['u1'] : opts.manual ?? ['u2', 'u3', 'u1'];
    await importAsNewTree(page, {
        persons: {
            j: p('j', { firstName: 'Josef', lastName: 'Ostružina', gender: 'male', birthDate: '1841', deathDate: '1915', partnerships: unions,
                ...(opts.manual ? { marriageOrderManual: true } : {}), ...(opts.locked ? { isLocked: true } : {}) }),
            a: p('a', { firstName: 'Anna', lastName: 'Kmínková', birthDate: '1845', deathDate: '1880', partnerships: ['u1'] }),
            ...(opts.single ? {} : {
                m: p('m', { firstName: 'Marie', lastName: 'Pomněnková', birthDate: '1870', deathDate: '1940', partnerships: ['u2'] }),
                t: p('t', { firstName: opts.long ? 'Terezie Barbora Kunigunde' : 'Terezie', lastName: opts.long ? 'Jeřabinová-Ostružinová-Bezinková' : 'Jeřabinová', birthDate: '1850', deathDate: '1899', partnerships: ['u3'] }),
            }),
        },
        partnerships: {
            u1: { id: 'u1', person1Id: 'j', person2Id: 'a', status: 'married', childIds: [], startDate: '1866-02-14' },
            ...(opts.single ? {} : {
                u2: { id: 'u2', person1Id: 'j', person2Id: 'm', status: 'married', childIds: [], startDate: '1908' },
                u3: { id: 'u3', person1Id: 'j', person2Id: 't', status: 'married', childIds: [] },
            }),
        },
    }, 'Ostružinovi');
    await page.evaluate(() => window.Strom.TreeRenderer.setFocus('j' as never));
}

const win = (page: Page) => page.locator('#person-page-modal');
const dlg = (page: Page) => page.locator('#marriage-order-modal');
const link = (page: Page) => win(page).locator('#pp-sec-family .pp-sec-head [data-pp-action="marriage-order"]');
const row = (page: Page, name: string) => dlg(page).locator('.mo-row').filter({ hasText: name });
const up = (r: Locator) => r.locator('button[data-mo-dir="up"]');
const down = (r: Locator) => r.locator('button[data-mo-dir="down"]');

async function openPage(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showPersonPage('j' as never));
    await expect(win(page)).toBeVisible();
}

/** The dialog's rows as "number when name years". */
const rows = (page: Page) => dlg(page).locator('.mo-row').evaluateAll(els => els.map(el =>
    [el.querySelector('.mo-n'), el.querySelector('.mo-when'), el.querySelector('.mo-who')].map(x => x?.textContent ?? '').join(' ')));

/** The partners on the person page, in their order (3 unions: the upright family tree). */
const pagePartners = (page: Page) => win(page).locator('#pp-sec-family .pp-rail-u .pp-rail-side .pp-ft-name').allTextContents();

const stored = (page: Page) => page.evaluate(() => {
    const j = window.Strom.DataManager.getData().persons['j' as never] as { partnerships: string[]; marriageOrderManual?: boolean };
    return { order: j.partnerships, manual: j.marriageOrderManual ?? false };
});

const pillNumber = (page: Page, name: string) => card(page, name).locator('.union-order-pill .uo-num').first();

test.describe('order of marriages from the person page (spec 152 §2)', () => {
    test('the link opens the small dialog; ↑ sets the order by hand, Save draws the page and the tree anew, one step back', async ({ page }) => {
        await setup(page);
        await openPage(page);
        expect(await pagePartners(page)).toEqual(['Anna Kmínková', 'Marie Pomněnková', 'Terezie Jeřabinová']);
        await expect(win(page).locator('.mo-ppnote')).toHaveCount(0);
        await expect(link(page)).toHaveText('Order of marriages…');
        await link(page).click();
        await expect(dlg(page).locator('.modal.mo-dlg')).toBeVisible();
        // Over the page, which stays open under it.
        await expect(win(page)).toBeVisible();
        await expect(dlg(page).locator('h2')).toHaveText('Order of marriages: Josef Ostružina');
        expect(await rows(page)).toEqual([
            '1st ⚭ 1866 Anna Kmínková1845–1880', '2nd ⚭ 1908 Marie Pomněnková1870–1940', '3rd ⚭ ? Terezie Jeřabinová1850–1899',
        ]);
        await expect(dlg(page).locator('.mo-state')).toHaveText('Order: by dates');
        await expect(dlg(page).locator('.mo-bydates, .mo-note, .mo-dot')).toHaveCount(0);
        await expect(up(row(page, 'Anna'))).toBeDisabled();
        await expect(row(page, 'Marie').locator('.mo-who')).toHaveAttribute('title', 'Marie Pomněnková');

        await up(row(page, 'Marie')).click();
        expect(await rows(page)).toEqual([
            '1st ⚭ 1908 Marie Pomněnková1870–1940', '2nd ⚭ 1866 Anna Kmínková1845–1880', '3rd ⚭ ? Terezie Jeřabinová1850–1899',
        ]);
        await expect(down(row(page, 'Marie'))).toBeFocused();
        await expect(dlg(page).locator('.mo-live')).toHaveText('Marie Pomněnková: 1 of 3');
        await expect(dlg(page).locator('.mo-state')).toHaveText('Order: arranged by hand');
        await expect(dlg(page).locator('.mo-bydates')).toBeVisible();
        await expect(dlg(page).locator('.mo-note')).toHaveText('The order does not match the wedding dates.');
        await expect(row(page, 'Marie').locator('.mo-when .mo-dot')).toHaveAttribute('aria-label', 'The order does not match the wedding dates.');
        await expect(row(page, 'Anna').locator('.mo-dot')).toHaveCount(1);
        await expect(row(page, 'Terezie').locator('.mo-dot')).toHaveCount(0);
        expect(await stored(page)).toEqual({ order: ['u2', 'u3', 'u1'], manual: false });

        await dlg(page).getByRole('button', { name: 'Save' }).click();
        await expect(dlg(page)).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: true });
        expect(await page.evaluate(() => window.Strom.DataManager.lastUndoDescription())).toMatch(/^Order of marriages: Josef Ostružina/);
        // The page drawn anew: the families in the new order, the quiet note; the focus back on the link.
        await expect.poll(() => pagePartners(page)).toEqual(['Marie Pomněnková', 'Anna Kmínková', 'Terezie Jeřabinová']);
        await expect(win(page).locator('#pp-sec-family .mo-ppnote'))
            .toHaveText('Marriages arranged by hand · The order does not match the wedding dates.');
        await expect(link(page)).toBeFocused();
        // The tree behind the page: "1st" on Marie.
        await expect(pillNumber(page, 'Marie')).toHaveText('1st');
        await expect(pillNumber(page, 'Anna')).toHaveText('2nd');
    });

    test('Esc and × are Cancel: nothing stored, the page stays; "By dates" in the dialog', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'] });
        await openPage(page);
        await expect(win(page).locator('.mo-ppnote')).toBeVisible();
        await link(page).click();
        await down(row(page, 'Anna')).click();
        await page.keyboard.press('Escape');
        await expect(dlg(page)).toHaveCount(0);
        await expect(win(page)).toBeVisible();
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: true });

        await link(page).click();
        expect((await rows(page)).map(r => r.split(' ')[0] + ' ' + r.split(' ')[3])).toEqual(['1st Marie', '2nd Anna', '3rd Terezie']);
        await dlg(page).locator('.mo-bydates').click();
        await expect(dlg(page).locator('.mo-state')).toHaveText('Order: by dates');
        await expect(dlg(page).locator('.mo-state')).toBeFocused();
        await expect(dlg(page).locator('.mo-bydates, .mo-note, .mo-dot')).toHaveCount(0);
        await dlg(page).locator('.close-btn').click();
        await expect(dlg(page)).toHaveCount(0);
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: true });

        // "By dates" saved: the mark goes, the note on the page too.
        await link(page).click();
        await dlg(page).locator('.mo-bydates').click();
        await dlg(page).getByRole('button', { name: 'Save' }).click();
        await expect(dlg(page)).toHaveCount(0);
        expect(await stored(page)).toEqual({ order: ['u2', 'u1', 'u3'], manual: false });
        await expect(win(page).locator('.mo-ppnote')).toHaveCount(0);
    });

    test('no link with one union', async ({ page }) => {
        await setup(page, { single: true });
        await openPage(page);
        await expect(win(page).locator('#pp-sec-family')).toBeVisible();
        await expect(win(page).locator('[data-pp-action="marriage-order"]')).toHaveCount(0);
    });

    test('a locked person: no link, the quiet note of the clash', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'], locked: true });
        await openPage(page);
        await expect(win(page).locator('#pp-sec-family')).toBeVisible();
        await expect(win(page).locator('[data-pp-action="marriage-order"]')).toHaveCount(0);
        await expect(win(page).locator('#pp-sec-family .mo-ppnote')).toBeVisible();
    });
});

test.describe('order of marriages in the tree check (spec 152 §4)', () => {
    test('the group, "Relationships…" opens the Relationships; the saved report has the group without buttons', async ({ page }) => {
        await setup(page, { manual: ['u2', 'u1', 'u3'] });
        const treeId = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await page.evaluate((id) => window.Strom.UI.openTreeHealthReport({ treeId: id }), treeId);
        const report = page.locator('#tree-health-modal');
        await expect(report).toBeVisible();
        const group = report.locator('.vq-group').filter({ hasText: 'Marriage order set by hand does not match the dates' });
        await expect(group).toHaveCount(1);
        const head = group.locator('.vq-group-head');
        if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
        const issue = group.locator('.vq-row[data-type="marriageOrderClash"]');
        await expect(issue.locator('.validation-person-link')).toHaveText('Josef Ostružina');
        await expect(issue.locator('.validation-issue-detail')).toContainText('Marie Pomněnková');
        await expect(issue.locator('.vq-actions button')).toHaveText(['Relationships…', 'Not an error']);
        await expect(issue.locator('.validation-fix-btn')).toHaveCount(0);

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            report.locator('[data-kst="save"]').click(),
        ]);
        const html = await (await import('node:fs/promises')).readFile(await download.path(), 'utf8');
        expect(html).toContain('<h4 class="kf-group-h">Marriage order set by hand does not match the dates <span class="kf-n">1</span></h4>');
        expect(html).toContain('<span class="kf-name">Josef Ostružina</span>');
        expect(html).not.toContain('<button');
        expect(html).not.toContain('Relationships…');

        await issue.locator('[data-vq="openRelationships"]').click();
        await expect(report).toHaveCount(0);
        const panel = page.locator('#relationships-modal');
        await expect(panel).toBeVisible();
        await expect(panel.locator('.mo-state')).toHaveText('Order: arranged by hand');
        await expect(panel.locator('.mo-note')).toBeVisible();
    });
});

test.describe('order of marriages: a long partner name (verification of 152, finding 1)', () => {
    for (const width of [1440, 390]) {
        test(`only the name is cut, the years stay seen (${width} px)`, async ({ page }) => {
            await setup(page, { long: true });
            await page.setViewportSize({ width, height: 900 });
            await openPage(page);
            await link(page).click();
            const r = row(page, 'Terezie');
            await expect(r.locator('.mo-yrs')).toHaveText('1850–1899');
            const box = await r.evaluate(el => {
                const who = el.querySelector('.mo-who')!.getBoundingClientRect();
                const yrs = el.querySelector('.mo-yrs')!.getBoundingClientRect();
                const name = el.querySelector('.mo-who-name') as HTMLElement;
                return { inside: yrs.left >= who.left - 0.5 && yrs.right <= who.right + 0.5, width: yrs.width, cut: name.scrollWidth > name.clientWidth };
            });
            expect(box.inside).toBe(true);
            expect(box.width).toBeGreaterThan(40);
            expect(box.cut).toBe(true);
            await expect(r.locator('.mo-who')).toHaveAttribute('title', 'Terezie Barbora Kunigunde Jeřabinová-Ostružinová-Bezinková');
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        });
    }
});
