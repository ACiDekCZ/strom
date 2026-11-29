import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, importAsNewTree, type SeedPerson } from './helpers.js';

/**
 * View mode on the screens (spec 153 §4–§6, §8): nothing on them changes the
 * tree. The ⋯ menu has its own set (Anniversaries · Lists · Materials ·
 * Sources · outputs · Tree overview), no Research or Tree ›; the Table shows
 * no check column or mark (the saved view keeps them); the tree overview has
 * no checks' sections; Settings hide what writes; a tree following a research
 * says so in ⋯; an empty tree offers Edit only.
 */

const FAMILY: Record<string, SeedPerson> = {
    // Death recorded before the birth: a finding the Table marks outside view mode.
    g: { firstName: 'Garrick', lastName: 'Wrenhallow', birthDate: '1900-04-02', deathDate: '1890-01-05' },
    o: { firstName: 'Orla', lastName: 'Wrenhallow', gender: 'female', birthDate: '1880-03-01' },
    f: { firstName: 'Fenwick', lastName: 'Wrenhallow', birthDate: '1895-06-01', parents: ['o'] },
};

async function storedTree(page: Page): Promise<string> {
    return page.evaluate(() => JSON.stringify({
        persons: window.Strom.DataManager.getData().persons,
        sources: window.Strom.DataManager.getData().sources ?? {},
        views: window.Strom.DataManager.getData().tableViews ?? [],
    }));
}

async function toggleBrowseFromMenu(page: Page, on: boolean): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-browse-row').click();
    if (on) await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    else await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
}

/** The ids of the ⋯ rows shown, top to bottom. */
async function shownMenuRows(page: Page): Promise<string[]> {
    return page.locator('#actions-menu-dropdown .tree-switcher-action[id]').evaluateAll(els => els
        .filter(el => (el as HTMLElement).offsetParent !== null)
        .map(el => el.id));
}

test.describe('desktop (1440)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('⋯, Table, tree overview, Settings and the tree switcher change nothing in view mode', async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
        await openApp(page);
        await seedTree(page, FAMILY, 'Wrenhallow', 'f');
        // A source, so ⋯ › Sources is there to read.
        await page.evaluate(() => {
            window.Strom.DataManager.addSource({ title: 'Parish register Example' } as never);
        });
        await page.locator('#view-mode-table').click();
        const head = page.locator('#table-container .tv-headrow [data-col="nFind"]');
        await expect(head).toBeVisible();
        await expect(page.locator('#table-container .tv-body .tv-mark--error').first()).toBeVisible();
        const before = await storedTree(page);

        // On with the Table open: it is drawn again without the checks' column and marks.
        await toggleBrowseFromMenu(page, true);
        await expect(page.locator('#table-container .tv-grid')).toBeVisible();
        await expect(head).toHaveCount(0);
        await expect(page.locator('#table-container .tv-mark')).toHaveCount(0);
        await expect(page.locator('#table-container .has-issue')).toHaveCount(0);

        // ⋯: its own set, in its order; no Research, Tree › or the follow note.
        await page.locator('.actions-menu-btn').click();
        const rows = await shownMenuRows(page);
        expect(rows).not.toContain('research-menu-row');
        expect(rows).not.toContain('actions-tree-row');
        expect(rows).toContain('actions-view-overview-row');
        expect(rows).toContain('actions-sources-row');
        expect(rows.indexOf('actions-lists-row')).toBeLessThan(rows.indexOf('actions-sources-row'));
        expect(rows.indexOf('actions-ann-row')).toBeLessThan(rows.indexOf('actions-lists-row'));
        expect(rows.indexOf('actions-export-row')).toBeLessThan(rows.indexOf('actions-view-overview-row'));
        await expect(page.locator('#actions-browse-follow')).toBeHidden();

        // Tree overview: no "What to focus on" and no Data quality; the other sections stay.
        await page.locator('#actions-view-overview-row').click();
        const tov = page.locator('#tree-overview-modal');
        await expect(tov.locator('.tov-sec[data-section="ancestors"]')).toBeVisible();
        await expect(tov.locator('.tov-sec[data-section="quality"]')).toHaveCount(0);
        await expect(tov.locator('.tov-sec[data-section="focus"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(tov).toHaveCount(0);

        // The tree check does not open from a link or a key either.
        await page.evaluate(() => window.Strom.UI.openTreeHealthDialog());
        await expect(page.locator('.modal-overlay.active')).toHaveCount(0);

        // Settings: what writes or belongs to the research is not there; the look and the notices stay.
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-settings-row').click();
        const settings = page.locator('#settings-modal');
        await expect(settings.locator('#on-this-day-toggle')).toBeAttached();
        await expect(settings.locator('label:has(#on-this-day-toggle)')).toBeVisible();
        for (const id of ['encryption-toggle', 'audit-log-toggle', 'suggest-duplicates-toggle', 'history-setting-toggle']) {
            await expect(settings.locator(`label:has(#${id})`)).toBeHidden();
        }
        await page.keyboard.press('Escape');

        // The tree switcher: the trees only.
        await page.evaluate(() => window.Strom.UI.updateTreeSwitcher());
        await expect(page.locator('#tree-switcher-import')).toHaveCount(0);

        expect(await storedTree(page)).toBe(before);

        // Back to editing: the saved view had its column all along.
        await page.locator('#vw-edit-btn').click();
        await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
        await expect(head).toBeVisible();
        expect(await storedTree(page)).toBe(before);
    });

    test('a tree following a research says so under View mode in ⋯; the research menu is not offered', async ({ page }) => {
        await openApp(page);
        await seedTree(page, FAMILY, 'Wrenhallow', 'f');
        await toggleBrowseFromMenu(page, true);
        await page.evaluate(() => window.Strom.DataManager.setLiveTree(window.Strom.DataManager.getCurrentTreeId()));
        await page.locator('.actions-menu-btn').click();
        const note = page.locator('#actions-browse-follow');
        await expect(note).toBeVisible();
        await expect(note).toHaveText('The tree follows the research.');
        await expect(note).toHaveAttribute('role', 'note');
        await expect(page.locator('#research-menu-row')).toBeHidden();
        await expect(page.locator('#research-menu-wrap')).toBeHidden();
        await expect(page.locator('#live-panel')).toHaveCount(0);
        // Out of view mode the note goes (the live panel is the research's again).
        await page.keyboard.press('Escape');
        await page.locator('#vw-edit-btn').click();
        await page.locator('.actions-menu-btn').click();
        await expect(note).toBeHidden();
        await page.evaluate(() => window.Strom.DataManager.setLiveTree(null));
    });

    test('phone 390: More says the tree follows the research under View mode', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openApp(page);
        await seedTree(page, FAMILY, 'Wrenhallow', 'f');
        await page.evaluate(() => window.Strom.UI.setBrowse(true));
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        await page.evaluate(() => window.Strom.DataManager.setLiveTree(window.Strom.DataManager.getCurrentTreeId()));
        await page.locator('#bb-view-more').click();
        const more = page.locator('.bottom-sheet-more');
        await expect(more.locator('.bottom-sheet-items > :first-child')).toHaveAttribute('id', 'sheet-browse');
        const note = more.locator('#sheet-browse-follow');
        await expect(note).toHaveText('The tree follows the research.');
        await expect(note).toHaveAttribute('role', 'note');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.DataManager.setLiveTree(null));
        await page.locator('#bb-view-more').click();
        await expect(page.locator('.bottom-sheet-more #sheet-browse')).toBeVisible();
        await expect(page.locator('#sheet-browse-follow')).toHaveCount(0);
    });
});

for (const [label, width, height] of [['desktop (1440)', 1440, 900], ['phone (390)', 390, 844]] as const) {
    test(`${label}: an empty tree in view mode offers Edit only`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openApp(page);
        await importAsNewTree(page, { persons: {}, partnerships: {} }, 'Example');
        await page.evaluate(() => window.Strom.UI.setBrowse(true));
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        const empty = page.locator('#vw-empty');
        await expect(empty).toBeVisible();
        await expect(empty.locator('p')).toHaveText('The tree is empty.');
        const offers = page.locator('#empty-state > .empty-state-text:not(.empty-state-locked) > .empty-state-actions');
        await expect(offers).toBeHidden();
        await expect(page.locator('#empty-state > .empty-state-ghosts')).toBeHidden();
        const box = await empty.locator('.vw-edit-plain').boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(width);
        await empty.locator('.vw-edit-plain').click();
        await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
        await expect(empty).toBeHidden();
        await expect(offers).toBeVisible();
    });
}
