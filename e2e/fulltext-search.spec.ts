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

    test('a chosen type chip under the pointer stays light with its frame, light and dark (spec 165 §3)', async ({ page }) => {
        await seedMillers(page);
        // The toolbar's buttons fade their fill: compare the colours, not a frame of the fade.
        await page.addStyleTag({ content: '*, *::before { transition: none !important; }' });
        for (const theme of ['light', 'dark']) {
            await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
            await input(page).click();
            await input(page).fill('mlynar');
            const chip = picker(page).locator('.person-picker-types [data-type="story"]');
            if (await chip.getAttribute('aria-checked') !== 'true') await chip.click();
            await expect(chip).toHaveAttribute('aria-checked', 'true');
            const look = () => chip.evaluate(e => { const c = getComputedStyle(e); return { bg: c.backgroundColor, fg: c.color }; });
            await page.mouse.move(1300, 850);
            const away = await look();
            await chip.hover();
            // Under the pointer the same light (dark) fill and the text's colour: never the toolbar buttons' dark green.
            expect(await look()).toEqual(away);
            const surface = await page.evaluate(() => { const d = document.createElement('div'); d.style.background = 'var(--surface)'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; });
            expect(away.bg).toBe(surface);
        }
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

        // Esc closes the panel; the focus is back in the search field.
        await page.keyboard.press('Escape');
        await expect(panel).toHaveCount(0);
        await expect(input(page)).toBeFocused();

        // "Show all (4)" of a group opens the panel with that type chosen.
        await page.evaluate(() => window.Strom.UI.clearSearchText());
        await input(page).click();
        await input(page).fill('mlynar');
        await picker(page).locator('.person-picker-more[data-type="note"]').click();
        await expect(panel.locator('.person-picker-group')).toHaveText(['Notes · 4']);
        await panel.locator('.ft-results-close').click();
        await expect(panel).toHaveCount(0);

        // A row of the panel opens where it was found: the story with the match marked.
        await input(page).click();
        await picker(page).locator('.person-picker-all').click();
        await panel.locator('.person-picker-types [data-type="all"]').click();
        await panel.locator('.person-picker-hit[data-hit^="story|"]').click();
        await expect(panel).toHaveCount(0);
        await expect(page.locator('#person-story-modal mark.ft-hit').first()).toHaveText('mlynář');
    });
});

test.describe('a snippet without markdown (spec 165 §2)', () => {
    // Invented: the Hroteks of Brodec; the story and the note written with markdown as the research writes them.
    const MD_PEOPLE: Record<string, SeedPerson> = {
        marie: {
            firstName: 'Marie', lastName: 'Hrotková', gender: 'female', birthDate: '1931', birthPlace: 'Brodec',
            story: { title: 'Dětství v Brodci', text: '## Dětství\n- Marie se narodila **14. ledna 1931** v [Brodci](https://example.org/brodec), *u mlýna*.' },
            notes: 'Pokřtěna **16. ledna** v kostele v [Talvíně](https://example.org/talvin).',
        },
        // Four notes: the list shows three, so "All results (n) ›" is there.
        jan: { firstName: 'Jan', lastName: 'Hrotek', birthDate: '1933', notes: 'Odešel **2. ledna 1950** do Kvělína.' },
        eliska: { firstName: 'Eliška', lastName: 'Hrotková', gender: 'female', birthDate: '1935', notes: 'Svatba *10. ledna 1960*.' },
        karel: { firstName: 'Karel', lastName: 'Hrotek', birthDate: '1937', notes: 'Mlynář od **ledna 1962**.' },
    };

    test('the list and the panel show the story and the note as plain text, the match marked', async ({ page }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedTree(page, MD_PEOPLE, 'Hrotková');
        await input(page).click();
        await input(page).fill('ledna');

        const story = picker(page).locator('.person-picker-hit[data-hit^="story|"]');
        await expect(story).toContainText('Marie se narodila 14. ledna 1931 v Brodci, u mlýna.');
        await expect(story.locator('mark').first()).toHaveText('ledna');
        // The notes by their owners' names: Eliška, Jan, Karel shown (Marie's in the panel).
        const note = picker(page).locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Odešel' });
        await expect(note).toContainText('Odešel 2. ledna 1950 do Kvělína.');
        await expect(picker(page).locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Svatba' })).toContainText('Svatba 10. ledna 1960.');
        for (const row of [story, note]) {
            const text = await row.textContent();
            expect(text).not.toMatch(/\*|\[|\]\(|example\.org|##/);
        }

        // The panel of every result reads them the same way.
        await picker(page).locator('.person-picker-all').click();
        const panel = page.locator('#ft-results-modal');
        await expect(panel.locator('.person-picker-hit[data-hit^="story|"]')).toContainText('Marie se narodila 14. ledna 1931 v Brodci');
        await expect(panel.locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Pokřtěna' })).toContainText('Pokřtěna 16. ledna v kostele v Talvíně.');
        await expect(panel.locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Odešel' })).toContainText('Odešel 2. ledna 1950 do Kvělína.');
        expect(await panel.locator('.person-picker-hit').allTextContents()).not.toContainEqual(expect.stringMatching(/\*|example\.org/));
        await panel.locator('.ft-results-close').click();

        // A phrase over the bold run finds the story.
        await page.evaluate(() => window.Strom.UI.clearSearchText());
        await input(page).click();
        await input(page).fill('"narodila 14. ledna 1931 v Brodci"');
        await expect(picker(page).locator('.person-picker-hit[data-hit^="story|"] mark').first()).toHaveText('narodila 14. ledna 1931 v Brodci');
    });
});

test.describe('a result opened where it was found (spec 165 §5)', () => {
    test('a story with the match marked, a note in the editor tinted, "Edit ›" on the field of the fact', async ({ page }) => {
        await seedMillers(page);
        await input(page).click();
        await input(page).fill('mlynar');
        await picker(page).locator('.person-picker-hit[data-hit^="story|"]').click();
        const story = page.locator('#person-story-modal');
        await expect(story).toBeVisible();
        await expect(story.locator('mark.ft-hit')).toHaveCount(1);
        await expect(story.locator('mark.ft-hit')).toHaveText('mlynář');
        // The list closed, the query stayed (another result can be opened).
        await expect(picker(page).locator('.person-picker-dropdown')).toBeHidden();
        await expect(input(page)).toHaveValue('mlynar');
        await page.keyboard.press('Escape');
        await expect(story).toBeHidden();

        // A person's note: the editor, the field tinted for a while (no mark can go into a field).
        await input(page).click();
        await picker(page).locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Jáchym' }).click();
        await expect(page.locator('#person-modal')).toBeVisible();
        await expect(page.locator('#input-notes')).toHaveClass(/\bft-found\b/);
        await expect(page.locator('#input-notes')).not.toHaveClass(/\bft-found\b/, { timeout: 5000 });
        await page.keyboard.press('Escape');
        await expect(page.locator('#person-modal')).toBeHidden();

        // A person found by the place of birth: "Edit ›" opens the editor on that field.
        await page.evaluate(() => window.Strom.UI.clearSearchText());
        await input(page).click();
        await input(page).fill('brodec');
        const edit = picker(page).locator('.person-picker-edit[data-edit="vavrinec"]');
        await expect(edit).toBeVisible();
        await edit.click();
        await expect(page.locator('#person-modal')).toBeVisible();
        await expect(page.locator('#input-birthplace')).toHaveClass(/\bft-found\b/);
    });

    test('view mode: no "Edit ›", a note opens on the person\'s page with the match marked', async ({ page }) => {
        await seedMillers(page);
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-browse-row').click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await input(page).click();
        await input(page).fill('brodec');
        await expect(picker(page).locator('.person-picker-item').first()).toBeVisible();
        await expect(picker(page).locator('.person-picker-edit')).toHaveCount(0);
        await input(page).fill('mlynar');
        await picker(page).locator('.person-picker-hit[data-hit^="note|"]', { hasText: 'Jáchym' }).click();
        await expect(page.locator('#person-page-modal mark.ft-hit').first()).toBeVisible();
        await expect(page.locator('#person-modal')).toBeHidden();
    });
});

test.describe('search of the tree on a phone (spec 165 §6)', () => {
    test.use({ hasTouch: true, isMobile: true });

    test('390: the list over the whole width, the chips in one scrolling row, the panel on the whole screen', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Hrotek');
        const open = page.locator('#search-open-btn');
        if (await open.isVisible()) await open.tap();
        await input(page).fill('mlynar');
        const dd = picker(page).locator('.person-picker-dropdown');
        await expect(picker(page).locator('.person-picker-group[data-group="note"]')).toBeVisible();
        await expect(dd).toHaveClass(/\bft-full\b/);
        const box = (await dd.boundingBox())!;
        expect(Math.round(box.x)).toBe(0);
        expect(Math.round(box.width)).toBe(390);
        // Down to the bottom bar (its tabs stay usable).
        const bar = await page.locator('#bottom-bar').boundingBox();
        expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(Math.round(bar ? bar.y : 844));
        const chips = picker(page).locator('.person-picker-types');
        await expect(chips).toHaveCSS('flex-wrap', 'nowrap');
        // The map's zoom block never floats over the list.
        await expect(page.locator('.control-block').first()).toHaveCSS('visibility', 'hidden');
        for (const row of await picker(page).locator('.person-picker-hit').all()) {
            expect(Math.round((await row.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
        }
        // "All results" stays in sight under the list.
        const all = picker(page).locator('.person-picker-all');
        await expect(all).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

        await all.tap();
        const panel = page.locator('#ft-results-modal');
        await expect(panel.locator('.person-picker-group[data-group="note"]')).toHaveText('Notes · 4');
        const sheet = (await panel.locator('.modal').boundingBox())!;
        expect(Math.round(sheet.x)).toBe(0);
        expect(Math.round(sheet.width)).toBe(390);
        expect(Math.round(sheet.height)).toBe(844);
        await expect(panel.locator('.person-picker-types')).toHaveCSS('flex-wrap', 'nowrap');
        await panel.locator('.person-picker-hit[data-hit^="story|"]').tap();
        await expect(page.locator('#person-story-modal mark.ft-hit').first()).toBeVisible();
    });

    test('390: a story with a long title keeps its owner\'s name, the title cut with "…" (spec 165 §2, §6)', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openApp(page);
        const long = 'Mlýn na Talvě a jeho dlouhá historie od roku 1700 až do zániku mlýnského kola za první republiky';
        await seedTree(page, { ...PEOPLE, vavrinec: { ...PEOPLE.vavrinec, story: { title: long, text: 'Vavřinec převzal mlýn po otci a byl mlynářem čtyřicet let.' } } }, 'Hrotek');
        const open = page.locator('#search-open-btn');
        if (await open.isVisible()) await open.tap();
        await input(page).fill('mlynar');
        const story = picker(page).locator('.person-picker-hit[data-hit^="story|"]');
        await expect(story).toContainText('Vavřinec');
        await story.scrollIntoViewIfNeeded();
        const m = await story.evaluate((row) => {
            const nm = row.querySelector('.person-picker-nm')!.getBoundingClientRect();
            const t = row.querySelector('.person-picker-name > .birth-year') as HTMLElement;
            return { nm: nm.width, nmRight: nm.right, title: t.getBoundingClientRect().left, cut: t.scrollWidth > t.clientWidth, ellipsis: getComputedStyle(t).textOverflow,
                rowOver: row.scrollWidth - row.clientWidth, right: row.getBoundingClientRect().right };
        });
        // The owner's name whole, the title after it, cut with "…" inside the row.
        const nameW = await story.locator('.person-picker-nm').evaluate(e => e.scrollWidth);
        expect(m.nm).toBeGreaterThanOrEqual(nameW - 1);
        expect(m.title).toBeGreaterThanOrEqual(m.nmRight - 1);
        expect(m.cut).toBe(true);
        expect(m.ellipsis).toBe('ellipsis');
        expect(m.rowOver).toBeLessThanOrEqual(0);
        expect(m.right).toBeLessThanOrEqual(390);
    });
});
