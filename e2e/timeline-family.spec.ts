import { test, expect, type Page, type Locator } from '@playwright/test';
import { openApp, seedTree, type SeedPerson } from './helpers.js';

/**
 * The family of a person on the Timeline (spec 164 §2, §3): the detail's
 * Family section in place of Contemporaries (the relatives by circle and
 * group, the relation, the shared time said without the person's name);
 * "Show on the axis" sets the window's selection "Family: …" and the scope
 * Selection; the circle's − / + in the detail and on the bar are one state
 * (O5); the bar's × brings back the selection and the scope before (O4); a
 * phone's sheet shows the section, its "Scope: … ▾" the short form.
 *
 * Marie Lísková (1850–1910): parents Jan and Anna, brother Petr, husband
 * Karel Bramborník, son Tomáš (circle 1); grandfather Vojtěch, nephew Luděk,
 * grandson Ota (circle 2); Karel's mother Hedvika outside her circles.
 * Everyone dead: no "now" in the texts.
 */
const PEOPLE: Record<string, SeedPerson> = {
    marie: { firstName: 'Marie', lastName: 'Lísková', gender: 'female', birthDate: '1850', deathDate: '1910', parents: ['jan', 'anna'], partners: ['karel'] },
    jan: { firstName: 'Jan', lastName: 'Lísek', gender: 'male', birthDate: '1820', deathDate: '1881', parents: ['vojtech'], partners: ['anna'] },
    anna: { firstName: 'Anna', lastName: 'Lísková', gender: 'female', birthDate: '1825', deathDate: '1895' },
    vojtech: { firstName: 'Vojtěch', lastName: 'Lísek', gender: 'male', birthDate: '1790', deathDate: '1860' },
    petr: { firstName: 'Petr', lastName: 'Lísek', gender: 'male', birthDate: '1848', deathDate: '1900', parents: ['jan', 'anna'] },
    karel: { firstName: 'Karel', lastName: 'Bramborník', gender: 'male', birthDate: '1845', deathDate: '1905', parents: ['hedvika'] },
    hedvika: { firstName: 'Hedvika', lastName: 'Bramborníková', gender: 'female', birthDate: '1820', deathDate: '1890' },
    tomas: { firstName: 'Tomáš', lastName: 'Bramborník', gender: 'male', birthDate: '1875', deathDate: '1940', parents: ['karel', 'marie'] },
    ludek: { firstName: 'Luděk', lastName: 'Lísek', gender: 'male', birthDate: '1880', deathDate: '1950', parents: ['petr'] },
    ota: { firstName: 'Ota', lastName: 'Bramborník', gender: 'male', birthDate: '1900', deathDate: '1970', parents: ['tomas'] },
};

/** The tree on the Timeline, every person in its rows (the scope Whole tree); a list "Lískovi" of three. */
async function setup(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE, 'Lísek', 'marie');
    await page.evaluate(() => window.Strom.DataManager.createPersonList({
        name: 'Lískovi', dynamic: false, personIds: ['marie', 'jan', 'petr'] as never[], sort: 'manual',
    }));
    // A phone has the Timeline in the More sheet: switched to directly.
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-toolbar')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
    await expect(bars(page)).toHaveCount(10);
}

const bars = (page: Page): Locator => page.locator('#timeline-container .timeline-bar:not(.is-pinned)');
const panelOf = (page: Page): Locator => page.locator('#tree-container > aside.tld');
const famOf = (root: Locator): Locator => root.locator('[data-sec="fam"]');
const ringValue = (root: Locator): Locator => root.locator('.ring .depth-stepper-value');
const scopeNow = (page: Page) => page.evaluate(() => window.Strom.UI.viewScope('timeline'));

/** Marie's detail open in the panel. */
async function openMarie(page: Page): Promise<Locator> {
    await page.locator('#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="marie"] .tl-bar-rect').click();
    const panel = panelOf(page);
    await expect(panel).toBeVisible();
    return panel;
}

test.describe('the Family section and the family on the axis, a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Family section stands in place of Contemporaries: circle 1 by groups, the relation and the shared time', async ({ page }) => {
        await setup(page);
        const panel = await openMarie(page);
        await expect(panel.locator('[data-sec="who"]')).toHaveCount(0);
        const fam = famOf(panel);
        await expect(fam).toBeVisible();
        await expect(fam.locator('.tld-sec-t')).toHaveText('Family');
        await expect(fam.locator('.tld-sec-n')).toHaveText('5');
        await expect(ringValue(fam)).toHaveText('1');
        await expect(fam.locator('.ring-add')).toHaveText('Closest family');
        await expect(fam.locator('.tld-fam-g')).toHaveText(['Parents', 'Siblings', 'Partners', 'Children']);
        const jan = fam.locator('.tld-who li', { hasText: 'Jan Lísek' });
        await expect(jan.locator('.tld-who-r')).toHaveText('father');
        await expect(jan.locator('.tld-who-m')).toContainText('1820–1881');
        // Said without the person's name (K1.5).
        await expect(jan.locator('.tld-with')).toHaveText('died when she was 31');
        await expect(fam.locator('.tld-who li', { hasText: 'Tomáš' }).locator('.tld-with')).toHaveText('born when she was 25');
        await expect(fam).not.toContainText('Marie');
        await expect(fam.locator('[data-tld-act="fam-show"]')).toHaveText('Show on the axis');
        await expect(fam.locator('[data-tld-act="fam-save"]')).toHaveText('Save as list…');
    });

    test('− / + in the detail and on the bar are one circle (O5): the list and the axis change at once', async ({ page }) => {
        await setup(page);
        const panel = await openMarie(page);
        const fam = famOf(panel);
        await fam.locator('[data-tld-act="fam-show"]').click();
        const ring = page.locator('#timeline-toolbar .tl-ring');
        await expect(ring).toBeVisible();
        await expect(ringValue(ring)).toHaveText('1');
        await expect(bars(page)).toHaveCount(6);
        // The switch names the family without its circle (the stepper shows it).
        await expect(page.locator('#timeline-scope-sel .timeline-scope-name')).toHaveText('Family: Marie Lísková');

        // + in the detail: the bar and the axis follow; the added rows light up a moment.
        await fam.locator('[data-ring-step="1"]').click();
        await expect(ringValue(fam)).toHaveText('2');
        await expect(ringValue(ring)).toHaveText('2');
        await expect(bars(page)).toHaveCount(9);
        await expect(fam.locator('.tld-sec-n')).toHaveText('8');
        await expect(fam.locator('.tld-fam-g')).toHaveText(['Parents', 'Siblings', 'Partners', 'Children', 'Grandparents', 'Nephews and nieces', 'Grandchildren']);
        await expect(fam.locator('.tld-who li.is-new')).toHaveCount(3);
        await expect(fam.locator('.tld-who li.is-new')).toHaveCount(0);

        // − on the bar: the detail and the axis follow.
        await ring.locator('[data-ring-step="-1"]').click();
        await expect(ringValue(ring)).toHaveText('1');
        await expect(ringValue(fam)).toHaveText('1');
        await expect(bars(page)).toHaveCount(6);
        await expect(fam.locator('.tld-sec-n')).toHaveText('5');
    });

    test('Show on the axis: the selection and the scope Selection; × brings back the selection and the scope before (O4)', async ({ page }) => {
        await setup(page);
        // Before: the list "Lískovi" as the selection, the scope Whole tree (it highlighted).
        await page.locator('#timeline-scope-sel').click();
        const pop = page.locator('#timeline-container .timeline-scope-pick .sp-rodpick-pop');
        await pop.locator('li.sp-selpick-row[data-sec="lists"]', { hasText: 'Lískovi' }).locator('button').click();
        await expect(page.locator('#timeline-scope-sel')).toHaveClass(/active/);
        await expect(bars(page)).toHaveCount(3);
        await page.locator('#timeline-scope-tree').click();
        await expect(bars(page)).toHaveCount(10);

        const panel = await openMarie(page);
        await famOf(panel).locator('[data-tld-act="fam-show"]').click();
        await expect(page.locator('#timeline-scope-sel')).toHaveClass(/active/);
        await expect(page.locator('#timeline-scope-sel')).toContainText('Marie Lísková');
        expect(await scopeNow(page)).toBe('sel');
        await expect(bars(page)).toHaveCount(6);

        const x = page.locator('#timeline-toolbar .tl-ring .tl-chip-x');
        await expect(x).toHaveAttribute('aria-label', 'Clear the selection Family: Marie Lísková');
        await expect(x).toHaveAttribute('title', 'Clear the selection (back to the previous one)');
        await x.click();
        await expect(page.locator('#timeline-toolbar .tl-ring')).toBeHidden();
        await expect(page.locator('#timeline-scope-sel')).toContainText('Lískovi');
        await expect(page.locator('#timeline-scope-tree')).toHaveClass(/active/);
        await expect(bars(page)).toHaveCount(10);

    });

    test('Family on the axis from ⋯ without a selection before: circle 1; × leaves no selection and the scope as it was (O4)', async ({ page }) => {
        await setup(page);
        const panel = await openMarie(page);
        await panel.locator('.tld-more').click();
        await page.locator('.context-menu.tld-menu [data-action="family"]').click();
        const ring = page.locator('#timeline-toolbar .tl-ring');
        await expect(ring).toBeVisible();
        await expect(ringValue(ring)).toHaveText('1');
        expect(await scopeNow(page)).toBe('sel');
        await expect(bars(page)).toHaveCount(6);
        await ring.locator('.tl-chip-x').click();
        await expect(ring).toBeHidden();
        expect(await scopeNow(page)).toBe('tree');
        // No selection: the Selection part says only "Selection ▾".
        await expect(page.locator('#timeline-scope-sel')).toHaveText(/^Selection\s*▾$/);
        await expect(bars(page)).toHaveCount(10);
    });
});

test.describe('the Family section, a phone upright (390, touch)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the sheet shows the Family section; Family on the axis: the scope button in the short form, no stepper on the bar', async ({ page }) => {
        await setup(page);
        await page.locator('#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="marie"] .tl-bar-rect').tap();
        const sheet = page.locator('.bottom-sheet.tld-sheet');
        await expect(sheet).toBeVisible();
        await sheet.locator('[data-tld-act="full"]').tap();
        await expect(sheet).toHaveClass(/is-full/);
        const fam = famOf(sheet);
        await fam.scrollIntoViewIfNeeded();
        await expect(fam.locator('.tld-fam-g').first()).toHaveText('Parents');
        await expect(fam.locator('.tld-who li', { hasText: 'Jan Lísek' }).locator('.tld-with')).toHaveText('died when she was 31');
        // The circle's buttons are touch targets.
        const plus = (await fam.locator('[data-ring-step="1"]').boundingBox())!;
        expect(plus.width).toBeGreaterThanOrEqual(43);
        expect(plus.height).toBeGreaterThanOrEqual(43);
        for (const el of [sheet, fam]) {
            expect(await el.evaluate(n => n.scrollWidth - n.clientWidth), 'nothing wider than the sheet').toBeLessThanOrEqual(0);
        }

        await sheet.locator('[data-tld-act="family"]').tap();
        await expect.poll(() => scopeNow(page)).toBe('sel');
        await expect(page.locator('.timeline-scope-btn-label')).toContainText('Family: M. Lísková · 1');
        await expect(page.locator('#timeline-toolbar .tl-ring')).toBeHidden();
        await expect(bars(page)).toHaveCount(6);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
});
