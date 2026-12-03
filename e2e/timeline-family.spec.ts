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
        // A husband by the marriage, as the chronology names him; not "husband / partner" (N1 of 164 U2).
        await expect(fam.locator('.tld-who li', { hasText: 'Karel' }).locator('.tld-who-r')).toHaveText('husband');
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

/**
 * The shared time on the axis (spec 164 §4, O3, §9, §10): the family of
 * Marie (circle 2) with her sister Rozálie, whose birth year is not known,
 * and Tomáš as the focused person (pinned under Marie).
 */
const PEOPLE_SHARED: Record<string, SeedPerson> = {
    ...PEOPLE,
    rozalie: { firstName: 'Rozálie', lastName: 'Lísková', gender: 'female', deathDate: '1899', parents: ['jan', 'anna'] },
};

async function setupShared(page: Page, lang?: 'de'): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE_SHARED, 'Lísek', 'tomas');
    if (lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), lang);
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
    await expect(page.locator('#timeline-toolbar')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
    await expect(bars(page)).toHaveCount(10);
    await page.evaluate(() => window.Strom.UI.showFamilyOnAxis('marie' as never, 2));
    await expect.poll(() => scopeNow(page)).toBe('sel');
    // Circle 2 (9 people) and Rozálie at the end.
    await expect(bars(page)).toHaveCount(10);
}

const rowOf = (page: Page, id: string): Locator => page.locator(`#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="${id}"]`);

/**
 * Nothing on the plot covers another thing: each note beside a line stays in
 * the plot and clear of the other rows' lines, the other notes and the event
 * labels; the row without a birth year's text in the plot.
 */
async function notesClear(page: Page): Promise<{ notes: number; problems: string[] }> {
    return page.evaluate(() => {
        const svg = document.querySelector<SVGSVGElement>('#timeline-container svg.timeline-svg')!;
        const s = svg.getBoundingClientRect();
        const labelW = window.innerWidth <= 640 ? 96 : 160;
        const box = (el: Element) => {
            const r = el.getBoundingClientRect();
            return { id: el.closest<SVGGElement>('.timeline-bar')?.dataset.personId ?? '', x1: r.left, x2: r.right, y1: r.top, y2: r.bottom };
        };
        const rows = '.timeline-bar:not(.is-pinned)';
        const notes = [...svg.querySelectorAll(`${rows} text.tl-with`)].map(box);
        const lines = [...svg.querySelectorAll(`${rows} .tl-bar-rect`)].map(box);
        const labels = [...svg.querySelectorAll(`${rows} .tl-dot-lbl`)].map(box);
        const meet = (a: { x1: number; x2: number; y1: number; y2: number }, b: typeof a) => a.x1 < b.x2 - 0.5 && b.x1 < a.x2 - 0.5 && a.y1 < b.y2 - 0.5 && b.y1 < a.y2 - 0.5;
        const problems: string[] = [];
        notes.forEach((n, i) => {
            if (n.x1 < s.left + labelW - 1 || n.x2 > s.right + 0.5) problems.push(`${n.id}: out of the plot`);
            for (const l of lines) if (l.id !== n.id && meet(n, l)) problems.push(`${n.id}: over the line of ${l.id}`);
            notes.forEach((m, j) => { if (j > i && meet(n, m)) problems.push(`${n.id}: over the note of ${m.id}`); });
            for (const l of labels) if (meet(n, l)) problems.push(`${n.id}: over a label of ${l.id}`);
        });
        for (const t of svg.querySelectorAll('text.tl-nobirth')) {
            const b = box(t);
            if (b.x1 < s.left + labelW - 1 || b.x2 > s.right + 0.5) problems.push(`${b.id}: the text without a birth year out of the plot`);
        }
        return { notes: notes.length, problems };
    });
}

test.describe('the shared time on the axis, a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the person\'s row on top, the years shared in full colour, the notes beside the lines, the birth and death across the plot', async ({ page }) => {
        await setupShared(page);
        // Marie first on top, then the focused Tomáš.
        await expect(page.locator('#timeline-container .timeline-bar.is-pinned:not(.tl-sticky *)')).toHaveCount(2);
        const pinned = await page.locator('#timeline-container svg > g.tl-rows > .timeline-bar.is-pinned, #timeline-container svg > .timeline-bar.is-pinned')
            .evaluateAll(gs => gs.map(g => (g as SVGGElement).dataset.personId));
        expect(pinned).toEqual(['marie', 'tomas']);

        const jan = rowOf(page, 'jan');
        await expect(jan.locator('.tl-bar-rect')).toHaveClass(/is-apart/);
        await expect(jan.locator('.tl-both')).toHaveCount(1);
        await expect(jan.locator('text.tl-with')).toHaveText('father · † when she was 31');
        await expect(jan.locator('text.tl-with .tl-with-r')).toHaveText('father');
        await expect(rowOf(page, 'tomas').locator('text.tl-with')).toHaveText('son · * when she was 25');
        // Vojtěch died when Marie was 10.
        await expect(rowOf(page, 'vojtech').locator('text.tl-with')).toHaveText('grandfather · † when she was 10');
        // Marie's own row: as it is.
        await expect(rowOf(page, 'marie').locator('.tl-bar-rect')).not.toHaveClass(/is-apart/);
        await expect(rowOf(page, 'marie').locator('text.tl-with')).toHaveCount(0);
        // The pale line at 0.3, the years shared at full.
        expect(await jan.locator('.tl-bar-rect').evaluate(el => getComputedStyle(el).opacity)).toBe('0.3');

        // Her birth and death across the plot; the years shared begin at her birth.
        await expect(page.locator('#timeline-container line.tl-ref')).toHaveCount(2);
        await expect(page.locator('#timeline-container svg > .tl-refs-tags .tl-ref-tag')).toHaveText(['* 1850', '† 1910']);
        const birthX = Number(await page.locator('#timeline-container line.tl-ref').first().getAttribute('x1'));
        expect(Number(await jan.locator('.tl-both').getAttribute('x'))).toBeCloseTo(birthX, 0);

        // Rozálie at the end with no line; the bar's note counts her (no "without a birth year").
        const last = page.locator('#timeline-container .timeline-bar:not(.is-pinned)').last();
        await expect(last).toHaveAttribute('data-person-id', 'rozalie');
        await expect(last.locator('.tl-bar-rect')).toHaveCount(0);
        await expect(last.locator('text.tl-nobirth')).toHaveText('sister · birth year unknown · † 1899');
        await expect(page.locator('#timeline-toolbar .tl-toolbar-note')).toHaveText('10 people');

        // The hover card says the relation, the person and the shared time.
        const jr = (await jan.locator('.tl-bar-rect').boundingBox())!;
        await page.mouse.move(jr.x + jr.width / 2, jr.y + jr.height / 2);
        await page.mouse.move(jr.x + jr.width / 2 + 2, jr.y + jr.height / 2);
        await expect(page.locator('.tl-hover')).toContainText('father · Marie Lísková: died when she was 31');

        // Back to the whole tree: no family on the axis, Rozálie left out again.
        await page.locator('#timeline-toolbar .tl-ring .tl-chip-x').click();
        await expect(page.locator('#timeline-container text.tl-with')).toHaveCount(0);
        await expect(page.locator('#timeline-container line.tl-ref')).toHaveCount(0);
        await expect(rowOf(page, 'rozalie')).toHaveCount(0);
        await expect(page.locator('#timeline-toolbar .tl-toolbar-note')).toContainText('without a birth year');
    });

    test('the family highlighted on the whole tree: the shared time too, the others as before', async ({ page }) => {
        await setupShared(page);
        await page.locator('#timeline-scope-tree').click();
        await expect(bars(page)).toHaveCount(11);
        await expect(rowOf(page, 'jan').locator('text.tl-with')).toHaveText('father · † when she was 31');
        // Hedvika is outside circle 2: dimmed, no note.
        await expect(rowOf(page, 'hedvika')).toHaveClass(/evidence-dim/);
        await expect(rowOf(page, 'hedvika').locator('text.tl-with')).toHaveCount(0);
    });

    test('German: the notes in the plot, nothing wider than the window', async ({ page }) => {
        await setupShared(page, 'de');
        await expect(rowOf(page, 'jan').locator('text.tl-with')).toContainText('als sie 31 war');
        await expect(rowOf(page, 'rozalie').locator('text.tl-nobirth')).toContainText('Geburtsjahr unbekannt');
        const r = await notesClear(page);
        expect(r.problems).toEqual([]);
        expect(r.notes).toBeGreaterThan(5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
    });
});

for (const width of [1440, 1024]) {
    test.describe(`the notes clear of each other and of the lines, ${width} px`, () => {
        test.use({ viewport: { width, height: 900 } });
        test('each note in the plot, over no other line, note or label; with the detail open too', async ({ page }) => {
            await setupShared(page);
            let r = await notesClear(page);
            expect(r.problems).toEqual([]);
            expect(r.notes).toBeGreaterThan(5);
            // Closer: the event labels come, the notes give them no room to cover.
            await page.evaluate(() => window.Strom.UI.showFamilyOnAxis('marie' as never, 'all'));
            await rowOf(page, 'jan').locator('.tl-bar-rect').click();
            await expect(panelOf(page)).toBeVisible();
            r = await notesClear(page);
            expect(r.problems).toEqual([]);
        });
    });
}

test.describe('the shared time on the axis, a phone upright (390, touch)', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    for (const lang of [undefined, 'de'] as const) {
        test(`the note under the name, none on the plot; the birth and death dotted${lang ? ' (German)' : ''}`, async ({ page }) => {
            await setupShared(page, lang);
            const jan = rowOf(page, 'jan');
            await expect(jan.locator('.tl-name')).toHaveClass(/has-sub/);
            await expect(jan.locator('.tl-with-sub')).toHaveText(lang ? /^Vater · † als sie 31 war$/i : 'father · † when she was 31');
            await expect(rowOf(page, 'karel').locator('.tl-with-sub')).toHaveText(lang ? /^Ehemann · / : /^husband · /);
            await expect(page.locator('#timeline-container text.tl-with')).toHaveCount(0);
            // The sub line stays in the name's column.
            const outside = await page.locator('#timeline-container .timeline-bar:not(.is-pinned) .tl-with-sub').evaluateAll(subs => subs.filter(s => {
                const fo = s.closest('foreignObject')!.getBoundingClientRect();
                const r = s.getBoundingClientRect();
                return !(r.left >= fo.left - 0.5 && r.right <= fo.right + 0.5 && r.top >= fo.top - 0.5 && r.bottom <= fo.bottom + 0.5);
            }).map(s => `${s.textContent}: ${JSON.stringify(s.getBoundingClientRect())} in ${JSON.stringify(s.closest('foreignObject')!.getBoundingClientRect())}`));
            expect(outside).toEqual([]);
            expect(await page.locator('#timeline-container line.tl-ref').first().evaluate(l => getComputedStyle(l).strokeDasharray)).toBe('1px, 2px');
            await expect(rowOf(page, 'rozalie').locator('text.tl-nobirth')).toBeVisible();
            const r = await notesClear(page);
            expect(r.problems).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
        });
    }
});
