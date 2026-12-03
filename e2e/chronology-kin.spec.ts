import { test, expect, type Page, type Locator } from '@playwright/test';
import { openApp, seedTree, type SeedPerson } from './helpers.js';

/**
 * The relation to the person in a chronology (spec 164 K1.7 §12): a row with
 * another person says what happened, the relation and the name ("Son Tomáš
 * Bramborník born"), the verb by that person's sex, neuter when unknown; the
 * relation is muted before the name; two relatives of one name carry their
 * birth year ("(* 1873)", with the age at death); own marriage "Married —
 * husband …"; the family's rows keep their text with the relation muted. On
 * the Timeline's detail and on the person page.
 *
 * Marie Lísková (1850–1910): parents Jan and Anna, husband Karel Bramborník,
 * sons Tomáš (1873–1875) and Tomáš (1878), daughter Hedvika, a child Ota of
 * unknown sex who lived three weeks. Everyone dead: no "now" in the texts.
 */
const PEOPLE: Record<string, SeedPerson> = {
    marie: { firstName: 'Marie', lastName: 'Lísková', gender: 'female', birthDate: '1850', deathDate: '1910', parents: ['jan', 'anna'], partners: ['karel'] },
    jan: { firstName: 'Jan', lastName: 'Lísek', gender: 'male', birthDate: '1820', deathDate: '1881', partners: ['anna'] },
    anna: { firstName: 'Anna', lastName: 'Lísková', gender: 'female', birthDate: '1825', deathDate: '1895' },
    karel: { firstName: 'Karel', lastName: 'Bramborník', gender: 'male', birthDate: '1845', deathDate: '1905' },
    tomas1: { firstName: 'Tomáš', lastName: 'Bramborník', gender: 'male', birthDate: '1873', deathDate: '1875', parents: ['karel', 'marie'] },
    tomas2: { firstName: 'Tomáš', lastName: 'Bramborník', gender: 'male', birthDate: '1878', deathDate: '1940', parents: ['karel', 'marie'] },
    hedvika: { firstName: 'Hedvika', lastName: 'Bramborníková', gender: 'female', birthDate: '1880', deathDate: '1950', parents: ['karel', 'marie'] },
    ota: { firstName: 'Ota', lastName: 'Bramborník', gender: 'unknown' as SeedPerson['gender'], birthDate: '1882-03-02', deathDate: '1882-03-20', parents: ['karel', 'marie'] },
};

/** The marriage of Marie and Karel in 1872 (seeded unions carry no date). */
async function setup(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, PEOPLE, 'Lísek', 'marie');
    await page.evaluate(() => {
        const S = window.Strom.DataManager;
        S.updatePartnership('u_karel_marie' as never, { startDate: '1872' } as never);
    });
}

/** Texts of the rows with the muted relation in brackets: "[Son] Tomáš Bramborník [(* 1873)] born" (without the person page's dates). */
async function texts(rows: Locator): Promise<string[]> {
    return rows.evaluateAll(els => els.map(el => {
        const c = el.cloneNode(true) as HTMLElement;
        c.querySelectorAll('.pp-dt').forEach(d => d.remove());
        c.querySelectorAll('.ev-rel').forEach(r => { r.textContent = `[${r.textContent}]`; });
        return (c.textContent ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
    }));
}

/** The relation is muted and keeps the text's weight; the name after it is not muted. */
async function expectMuted(rel: Locator, name: Locator): Promise<void> {
    const [r, n] = await Promise.all([
        rel.evaluate(el => ({ color: getComputedStyle(el).color, weight: getComputedStyle(el).fontWeight })),
        name.evaluate(el => getComputedStyle(el).color),
    ]);
    expect(r.weight).toBe('400');
    expect(r.color).not.toBe(n);
}

test.describe('the relation in a chronology, a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Timeline\'s detail: own points name the relation, two sons Tomáš told apart, the child of unknown sex neuter, the family\'s rows the relation muted', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('timeline'));
        await expect(page.locator('#timeline-toolbar')).toBeVisible();
        await page.evaluate(() => window.Strom.UI.setViewScope('timeline', 'tree'));
        await page.locator('#timeline-container .timeline-bar:not(.is-pinned)[data-person-id="marie"] .tl-bar-rect').click();
        const panel = page.locator('#tree-container > aside.tld');
        await expect(panel).toBeVisible();
        const rows = panel.locator('.tld-ev .tld-ev-t');
        const all = await texts(rows);
        expect(all).toEqual(expect.arrayContaining([
            'Married — [husband] Karel Bramborník',
            '[Son] Tomáš Bramborník [(* 1873)] born',
            '[Son] Tomáš Bramborník [(* 1878)] born',
            '[Daughter] Hedvika Bramborníková born',
            '[Son] Tomáš Bramborník [(* 1873, 2 years)] died',
            '[Child] Ota Bramborník born',
            '[Child] Ota Bramborník [(under 1 year)] died',
        ]));
        // The family's rows: the relation word muted, the text as before.
        expect(all).toEqual(expect.arrayContaining(['[father] Jan Lísek died (61 years)']));
        const son = panel.locator('.tld-ev', { hasText: '(* 1873)' }).first();
        await expectMuted(son.locator('.ev-rel').first(), son.locator('.tld-ev-t button, .tld-ev-t a').first());
        // A non-breaking space keeps the relation with the name.
        expect(await son.locator('.tld-ev-t').innerHTML()).toContain('</span>&nbsp;');
    });

    test('the person page: the sentences with the relation, the age at death, the twins\' years', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.showPersonPage('marie' as never));
        const pp = page.locator('.pp').first();
        await expect(pp).toBeVisible();
        const all = await texts(pp.locator('.pp-row .pp-t'));
        expect(all).toEqual(expect.arrayContaining([
            'Married — [husband] Karel Bramborník',
            '[Son] Tomáš Bramborník [(* 1873)] born',
            '[Son] Tomáš Bramborník [(* 1873, 2 years)] died',
            '[Child] Ota Bramborník born',
            '[Child] Ota Bramborník [(under 1 year)] died',
        ]));
        const row = pp.locator('.pp-row .pp-t', { hasText: '(* 1878)' }).first();
        await expectMuted(row.locator('.ev-rel').first(), row.locator('.pp-link').first());
    });
});
