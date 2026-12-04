import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers.js';

/**
 * The search of the tree in the toolbar (spec 165 §1–§4): one field finds
 * the people (today's order) and, under them, the other types of the tree
 * (stories, notes…) as groups of their own; the type chips narrow the
 * groups (the choice shows as a badge with the list closed, the funnel is off
 * without People); "All results (n) ›" opens the panel of every result.
 *
 * Invented family: the Hroteks of Brodec, millers on the Talva.
 */

const PEOPLE: Record<string, SeedPerson> = {
    vavrinec: {
        firstName: 'Vavřinec', lastName: 'Hrotek', birthDate: '1801', deathDate: '1866', birthPlace: 'Brodec', partners: ['ludmila'],
        story: { title: 'Mlýn na Talvě', text: 'Vavřinec převzal mlýn po otci a byl mlynářem čtyřicet let.' },
    },
    ludmila: {
        firstName: 'Ludmila', lastName: 'Hrotková', gender: 'female', birthDate: '1805', deathDate: '1870', partners: ['vavrinec'],
        notes: 'Dcera mlynáře z Talvína.',
    },
    bohumil: { firstName: 'Bohumil', lastName: 'Mlynárek', birthDate: '1830', deathDate: '1899', parents: ['vavrinec', 'ludmila'] },
    jachym: {
        firstName: 'Jáchym', lastName: 'Hrotek', birthDate: '1833', deathDate: '1901', parents: ['vavrinec', 'ludmila'],
        notes: 'Syn mlynáře, odešel do Kvělína.',
    },
    dorota: {
        firstName: 'Dorota', lastName: 'Hrotková', gender: 'female', birthDate: '1836', deathDate: '1910', parents: ['vavrinec', 'ludmila'],
        notes: 'Provdaná za mlynáře v Olšinkách.',
    },
    kristof: {
        firstName: 'Kryštof', lastName: 'Hrotek', birthDate: '1839', deathDate: '1915', parents: ['vavrinec', 'ludmila'],
        notes: 'Pomocník mlynáře, pak tesař.',
    },
};

async function seedMillers(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Hrotek');
}

const input = (page: Page) => page.locator('#toolbar-search-picker .person-picker-input');
const picker = (page: Page) => page.locator('#toolbar-search-picker');

test.describe('search of the tree (spec 165 §1–§4)', () => {
    test('"mlynar" finds the person by name, then the story and the notes under the people', async ({ page }) => {
        await seedMillers(page);
        await expect(input(page)).toHaveAttribute('placeholder', 'Search the tree…');
        await expect(input(page)).toHaveAttribute('aria-label', 'Search the tree…');

        // The empty field: the hint and the syntax over the people.
        await input(page).click();
        await expect(picker(page).locator('.person-picker-note').first()).toContainText('Searches people, stories, notes');

        await input(page).fill('mlynar');
        const heads = picker(page).locator('.person-picker-group');
        await expect(heads.first()).toHaveText(/^People · \d+$/);
        await expect(picker(page).locator('.person-picker-group[data-group="story"]')).toHaveText('Stories · 1');
        await expect(picker(page).locator('.person-picker-group[data-group="note"]')).toHaveText('Notes · 4');
        // People first: the name found.
        await expect(picker(page).locator('.person-picker-item:not(.person-picker-hit)').first()).toContainText('Bohumil');
        // The story: its owner, its own title, the match marked.
        const story = picker(page).locator('.person-picker-hit[data-hit^="story|"]');
        await expect(story).toHaveCount(1);
        await expect(story).toContainText('Vavřinec');
        await expect(story).toContainText('Mlýn na Talvě');
        await expect(story.locator('mark').first()).toBeVisible();
        // Notes: three shown, "Show all (4)".
        await expect(picker(page).locator('.person-picker-hit[data-hit^="note|"]')).toHaveCount(3);
        await expect(picker(page).locator('.person-picker-more[data-type="note"]')).toHaveText('Show all (4)');

        // The arrows walk the people into the groups below them.
        const options = picker(page).locator('[role="option"]');
        const n = await options.count();
        for (let i = 0; i < n; i++) await input(page).press('ArrowDown');
        await expect(options.nth(n - 1)).toHaveClass(/selected/);
    });

    test('the type chips narrow the groups; the badge and the funnel follow the choice', async ({ page }) => {
        await seedMillers(page);
        await input(page).click();
        await input(page).fill('mlynar');
        const chips = picker(page).locator('.person-picker-types');
        await expect(chips.locator('[data-type="all"]')).toHaveAttribute('aria-checked', 'true');
        await expect(chips.locator('[data-type="story"]')).toHaveText('Stories 1');

        await chips.locator('[data-type="story"]').click();
        await expect(chips.locator('[data-type="story"]')).toHaveAttribute('aria-checked', 'true');
        await expect(chips.locator('[data-type="all"]')).toHaveAttribute('aria-checked', 'false');
        await expect(picker(page).locator('.person-picker-group')).toHaveText(['Stories · 1']);
        await chips.locator('[data-type="note"]').click();
        await expect(picker(page).locator('.person-picker-group')).toHaveText(['Stories · 1', 'Notes · 4']);

        // People left out: the funnel is off; the list closed shows "2 types".
        await expect(page.locator('#search-filter-toggle')).toHaveAttribute('aria-disabled', 'true');
        await page.locator('.toolbar .search-magnifier').click({ force: true });
        await page.mouse.click(700, 600);
        await expect(picker(page).locator('.person-picker-dropdown')).toBeHidden();
        await expect(page.locator('#search-types-badge')).toBeVisible();
        await expect(page.locator('#search-types-badge')).toHaveText('2 types');
        await expect(page.locator('#search-types-badge')).toHaveAttribute('title', 'Searching only in: Stories, Notes');

        // The choice stays when the list opens again; All brings every group back.
        await input(page).click();
        await expect(page.locator('#search-types-badge')).toBeHidden();
        await expect(chips.locator('[data-type="story"]')).toHaveAttribute('aria-checked', 'true');
        await chips.locator('[data-type="all"]').click();
        await expect(picker(page).locator('.person-picker-group').first()).toHaveText(/^People · \d+$/);
        await expect(page.locator('#search-filter-toggle')).not.toHaveAttribute('aria-disabled', 'true');

        // × in the field: the query and the choice go.
        await chips.locator('[data-type="note"]').click();
        await page.evaluate(() => window.Strom.UI.clearSearchText());
        await expect(input(page)).toHaveValue('');
        await expect(page.locator('#search-types-badge')).toBeHidden();
        await input(page).fill('mlynar');
        await expect(chips.locator('[data-type="all"]')).toHaveAttribute('aria-checked', 'true');
    });

    test('"All results (n) ›" opens the panel of every result; a row opens where it was found', async ({ page }) => {
        await seedMillers(page);
        await input(page).click();
        await input(page).fill('mlynar');
        await expect(picker(page).locator('.person-picker-group[data-group="note"]')).toBeVisible();
        const all = picker(page).locator('.person-picker-all');
        await expect(all).toBeVisible();
        await expect(all).toHaveText(/^All results \(\d+\) ›$/);
        await all.click();

        const panel = page.locator('#ft-results-modal');
        await expect(panel.locator('h2')).toHaveText('Search results');
        await expect(panel.locator('.ft-results-sub')).toContainText('“mlynar”');
        await expect(panel.locator('.ft-results-query')).toHaveValue('mlynar');
        await expect(panel.locator('.person-picker-group[data-group="note"]')).toHaveText('Notes · 4');
        await expect(panel.locator('.person-picker-hit[data-hit^="note|"]')).toHaveCount(4);
        await expect(panel.locator('.person-picker-types [data-type="all"]')).toHaveAttribute('aria-checked', 'true');

        // The chips are the list's: Stories alone.
        await panel.locator('.person-picker-types [data-type="story"]').click();
        await expect(panel.locator('.person-picker-group')).toHaveText(['Stories · 1']);

        // Esc closes the panel.
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);

        // "Show all (4)" of a group opens the panel with that type chosen.
        await page.evaluate(() => window.Strom.UI.clearSearchText());
        await input(page).click();
        await input(page).fill('mlynar');
        await picker(page).locator('.person-picker-more[data-type="note"]').click();
        await expect(panel.locator('.person-picker-group')).toHaveText(['Notes · 4']);
        await panel.locator('.ft-results-close').click();
        await expect(panel).toHaveCount(0);
    });
});
