import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, card } from './helpers.js';

/**
 * View mode (spec 153 §2, §3): a card opens the person's detail to read,
 * never the edit menu; the person page, the story reader and the edit form's
 * ways lead to reading only; no "?" card is drawn. Nothing changes the tree.
 */

const STORY = 'Jan Novak was born in a small village near the river. He worked as a carpenter for forty years. '
    + 'Later he moved to the town with his family and built a house there.';

const PEOPLE = {
    jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male' as const, partners: ['eva'], birthDate: '1950-03-01', story: { text: STORY } },
    eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female' as const, partners: ['jan'] },
    petr: { firstName: 'Petr', lastName: 'Novak', gender: 'male' as const, parents: ['jan', 'eva'], partners: ['unknown'] },
    // A childless "?" marriage: drawn when editing, not in view mode.
    unknown: { firstName: '?', lastName: '', gender: 'female' as const, isPlaceholder: true, partners: ['petr'] },
};

/** The tree's data as stored, to prove nothing changed. */
async function storedTree(page: Page): Promise<string> {
    return page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData().persons));
}

async function browseOn(page: Page): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-browse-row').click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await page.locator('.toast').filter({ hasText: 'View mode on' }).waitFor();
}

test('desktop: the card opens the detail to read, the person page and the story read only, no "?" card', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE);
    await expect(page.locator('.person-card.placeholder')).toHaveCount(1);
    // A cited birth: the tree has sources, so its cards carry the reliability mark.
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        DM.citePerson('jan' as never, DM.addSource({ title: 'Parish register Example', quality: 3 })!.id);
        window.Strom.TreeRenderer.render();
    });
    await expect(card(page, 'Jan').locator(':scope > .card-status-mark')).toBeVisible();
    const janHeight = (await card(page, 'Jan').boundingBox())!.height;
    const marks = await page.locator('#tree-canvas .person-card:not(.placeholder) > .card-status-mark').count();
    const before = await storedTree(page);

    await browseOn(page);
    // The drawing: no "?" card, no add tabs or relations tab, the cards of their size.
    await expect(page.locator('.person-card.placeholder')).toHaveCount(0);
    await expect(page.locator('.person-card .add-btn, .person-card .rel-link-icon')).toHaveCount(0);
    // The reliability mark is no check: it stays, seen and read (spec 166 K2.7).
    expect(marks).toBeGreaterThan(0);
    await expect(page.locator('#tree-canvas .person-card > .card-status-mark')).toHaveCount(marks);
    await expect(card(page, 'Jan').locator(':scope > .card-status-mark')).toBeVisible();
    expect((await card(page, 'Jan').boundingBox())!.height).toBeCloseTo(janHeight, 0);

    // A click: the detail (a dialog), the person, the story's lead, the family; no edit rows.
    await card(page, 'Jan').click();
    const detail = page.locator('.context-menu.vw-detail');
    await expect(detail).toBeVisible();
    await expect(detail).toHaveAttribute('role', 'dialog');
    await expect(detail.locator('.pp-name')).toContainText('Jan');
    await expect(detail.locator('.vw-story')).toContainText('born in a small village');
    await expect(detail.locator('.vw-story')).not.toContainText('built a house');
    await expect(detail.locator('.vw-fam')).toContainText('Petr');
    await expect(detail.locator('.vw-fam')).toContainText('Eva');
    await expect(detail.locator('.vw-pp-open .vw-primary')).toHaveText('Person page');
    await expect(detail.locator('.context-menu-item[data-action="focus"]')).toBeVisible();
    await expect(detail.locator('.context-menu-item[data-action="story"]')).toBeVisible();
    for (const action of ['edit', 'delete', 'archives', 'gift-tree', 'parent', 'partner', 'child', 'sibling', 'add-family', 'descendants']) {
        await expect(detail.locator(`[data-action="${action}"]`)).toHaveCount(0);
    }
    // The only second level: "Select ›" (a view); no Research ›, More › or Add.
    await expect(detail.locator('[data-submenu]:not([data-menu="select"], [data-menu="slideshow"]), .menu-chip, .card-signal-row')).toHaveCount(0);

    // A relative's name focuses on them; the detail closes.
    await detail.locator('.vw-fam button', { hasText: 'Petr' }).click();
    await expect(detail).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId())).toBe('petr');

    // "Read more": the story reader without Edit or approving.
    await card(page, 'Jan').click();
    await detail.locator('.vw-story button').click();
    const reader = page.locator('#person-story-modal');
    await expect(reader).toBeVisible();
    await expect(reader).toContainText('built a house');
    await expect(reader.locator('#person-story-edit, .story-approve, .story-nv-banner')).toHaveCount(0);
    await reader.locator('#person-story-close').click();
    await expect(reader).toHaveCount(0);

    // "Person page": read only, its ⋯ without Edit, portrait or crop.
    await card(page, 'Jan').click();
    await detail.locator('.vw-pp-open .vw-primary').click();
    const pp = page.locator('#person-page-modal');
    await expect(pp).toBeVisible();
    await expect(pp.locator('.pp-differs, .pp-waiting-open, .pp-health')).toHaveCount(0);
    await pp.locator('.pp-hbtn.pp-more').click();
    await expect(pp.locator('[data-pp-menu="focus"]')).toBeVisible();
    await expect(pp.locator('[data-pp-menu="edit"], [data-pp-menu="portrait"], [data-pp-menu="crop"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(pp).toHaveCount(0);

    // The edit form opens from nowhere: its way leads to the person page.
    await page.evaluate(() => { window.Strom.UI.showEditPersonModal('eva' as never); });
    await expect(page.locator('#person-modal')).not.toHaveClass(/\bactive\b/);
    await expect(pp).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pp).toHaveCount(0);

    // The keyboard: Enter on a card opens the detail with focus in it, Esc closes it and returns to the card.
    await card(page, 'Eva').focus();
    await page.keyboard.press('Enter');
    await expect(detail).toBeVisible();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('.vw-detail'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(detail).toHaveCount(0);
    await expect(card(page, 'Eva')).toBeFocused();

    expect(await storedTree(page)).toBe(before);

    // Edit again: the "?" card and the edit menu come back.
    await page.locator('#vw-edit-btn').click();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(page.locator('.person-card.placeholder')).toHaveCount(1);
    await card(page, 'Jan').click();
    await expect(page.locator('.context-menu.person-menu:not(.vw-detail)')).toBeVisible();
});

test('phone: a tap opens the detail as a sheet, without tiles or Add', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openApp(page);
    await seedTree(page, PEOPLE);
    const before = await storedTree(page);
    await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);

    await card(page, 'Jan').click();
    const sheet = page.locator('.bottom-sheet-person');
    await expect(sheet).toBeVisible();
    await expect(sheet).toHaveAttribute('role', 'dialog');
    await expect(sheet.locator('.vw-detail-sheet .pp-name')).toContainText('Jan');
    await expect(sheet.locator('.vw-detail-sheet .vw-primary')).toHaveText('Person page');
    await expect(sheet.locator('.sheet-tiles, .menu-chip, [data-action="edit"], [data-submenu]:not([data-menu="select"], [data-menu="slideshow"])')).toHaveCount(0);
    await expect(sheet.locator('.bottom-sheet-item[data-action="focus"]')).toBeVisible();
    await expect((await sheet.locator('.vw-detail-sheet .vw-primary').boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await sheet.locator('.vw-detail-sheet .vw-primary').click();
    await expect(page.locator('#person-page-modal')).toBeVisible();
    expect(await storedTree(page)).toBe(before);
});

test('an open Sources dialog follows view mode: Cite goes and comes back with Edit, the reliability tags stay', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE);
    await page.evaluate(() => {
        const DM = window.Strom.DataManager;
        const book = DM.addSource({ title: 'Parish register Example', quality: 3 })!;
        DM.citePerson('jan' as never, book.id);
    });
    await page.evaluate(() => { window.Strom.UI.showPersonSourcesDialog('jan' as never); });
    const dialog = page.locator('#person-sources-modal');
    await expect(dialog.locator('.person-source-row')).toHaveCount(1);
    await expect(dialog.locator('.source-quality-tag')).not.toHaveCount(0);
    await expect(dialog.locator('#person-sources-cite')).toBeVisible();
    const before = await storedTree(page);

    await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await expect(dialog.locator('.person-source-row')).toHaveCount(1);
    // Reliability is no check (spec 166 K2.7): the tags stay in view mode.
    await expect(dialog.locator('#person-sources-cite')).toBeHidden();
    await expect(dialog.locator('.source-quality-tag')).not.toHaveCount(0);
    expect(await storedTree(page)).toBe(before);

    await page.evaluate(async () => { await window.Strom.UI.setBrowse(false); });
    await expect(dialog.locator('.source-quality-tag')).not.toHaveCount(0);
    await expect(dialog.locator('#person-sources-cite')).toBeVisible();
});

test('the Sources catalog in view mode only reads: no edit, delete or add, the entry read-only; Edit brings them back', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, PEOPLE);
    const id = await page.evaluate(() => window.Strom.DataManager.addSource({ title: 'Parish register Example', quality: 3 } as never)!.id);
    const sources = () => page.evaluate(() => Object.values(window.Strom.DataManager.getData().sources ?? {}).map(s => s.title));
    const catalog = page.locator('#sources-modal');

    await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await page.evaluate(() => { window.Strom.UI.showSourcesDialog(); });
    await expect(catalog).toHaveClass(/\bactive\b/);
    const row = catalog.locator('.source-row', { hasText: 'Parish register Example' });
    await expect(row).toHaveCount(1);
    await expect(row.locator('.source-edit-btn, .source-delete-btn, .source-more-btn')).toHaveCount(0);
    await expect(catalog.locator('.sources-footer .primary')).toBeHidden();
    // The entry opens to read: no Edit, no "Entry from the same register", no Add excerpt.
    await row.locator('.source-row-open').click();
    const viewer = page.locator('#source-viewer-modal');
    await expect(viewer).toHaveClass(/\bactive\b/);
    await expect(page.locator('#source-viewer-edit')).toBeHidden();
    await expect(page.locator('#source-viewer-same-book')).toBeHidden();
    await expect(viewer.locator('.viewer-add-excerpt')).toHaveCount(0);
    // Its reliability is read as when editing (spec 166 K2.7).
    await expect(page.locator('#source-viewer-meta .source-quality-tag')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.closeSourceViewer());
    // Nothing gets past the hidden controls: the editor does not open, deleting asks nothing and keeps the source.
    await page.evaluate((sid) => { window.Strom.UI.showEditSourceModal(sid); window.Strom.UI.showAddSourceModal(); }, id);
    await expect(page.locator('#source-editor-modal')).not.toHaveClass(/\bactive\b/);
    await page.evaluate((sid) => window.Strom.UI.deleteSource(sid), id);
    await expect(page.locator('#confirmation-modal')).not.toHaveClass(/\bactive\b/);
    expect(await sources()).toEqual(['Parish register Example']);
    await page.keyboard.press('Escape');

    await page.evaluate(async () => { await window.Strom.UI.setBrowse(false); });
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await page.evaluate(() => { window.Strom.UI.showSourcesDialog(); });
    await expect(row.locator('.source-edit-btn')).toBeVisible();
    await expect(catalog.locator('.sources-footer .primary')).toBeVisible();
    await row.locator('.source-delete-btn').click();
    const confirm = page.locator('#confirmation-modal');
    await expect(confirm).toHaveClass(/\bactive\b/);
    await confirm.locator('#confirm-ok-btn').click();
    await expect.poll(sources).toEqual([]);
});

test('view mode shows the same fact marks as editing; their tip reads, without an action (spec 167 §5)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    // The fictional Jilmovi: Josef Kedlubna's birth probable, citing a register; the marriage cited.
    await page.evaluate(async () => {
        const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
            ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
        const persons = {
            josef: P('josef', 'Josef', 'Kedlubna', 'male', {
                birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-02-02', birthStatus: 'probable',
                partnerships: ['u1'], birthSourceIds: ['s1'],
            }),
            bozena: P('bozena', 'Božena', 'Kedlubnová-Bramborníková', 'female', { birthDate: '1881-07-30', deathDate: '1950-01-12', partnerships: ['u1'] }),
        };
        const partnerships = { u1: { id: 'u1', person1Id: 'josef', person2Id: 'bozena', childIds: [], status: 'married', startDate: '1903-02-08', startPlace: 'Lipnovice', sourceIds: ['s2'] } };
        const sources = { s1: { id: 's1', title: 'Matrika narozených Bělokamen 1870–1890' }, s2: { id: 's2', title: 'Matrika oddaných Lipnovice 1890–1910' } };
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, sources } as never, 'Jilmovi');
        await window.Strom.TreeRenderer.setFocus('josef' as never);
    });
    await expect(card(page, 'Josef')).toBeVisible();
    const pp = page.locator('#person-page-modal');
    /** The marks of the person page and the cards, fact by fact. */
    const marks = async (): Promise<{ page: string[]; cards: number }> => {
        await page.evaluate(() => window.Strom.UI.showPersonPage('josef' as never));
        await expect(pp).toBeVisible();
        await expect(pp.locator('.pp-facts [data-fact="birth"]')).toBeVisible();
        const onPage = await pp.locator('.pp [data-fact-status]').evaluateAll(els => els
            .filter(e => !e.closest('.pp-sec--marks')).map(e => `${e.getAttribute('data-fact')}:${e.getAttribute('data-fact-status')}`));
        const cards = await page.locator('#tree-canvas .person-card > .card-status-mark').count();
        return { page: onPage, cards };
    };
    const editing = await marks();
    expect(editing.page).toContain('birth:probable');
    expect(editing.cards).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(pp).toHaveCount(0);

    await page.evaluate(async () => { await window.Strom.UI.setBrowse(true); });
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    expect(await marks()).toEqual(editing);
    // The tip of the birth's mark: the reason and the key's link, no Verify, no "Confirm by scan", no action.
    await pp.locator('.pp-facts button[data-fact="birth"]').click();
    const tip = page.locator('#status-tip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Matrika narozených Bělokamen');
    await expect(tip.locator('.st-help')).toBeVisible();
    await expect(tip.locator('.st-acts button, .st-v-btn')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // The card detail shows the marks as the person card does.
    await card(page, 'Josef').click();
    const detail = page.locator('.context-menu.vw-detail');
    await expect(detail).toBeVisible();
    const detailMarks = await detail.locator('[data-fact-status]').evaluateAll(els => els.map(e => `${e.getAttribute('data-fact')}:${e.getAttribute('data-fact-status')}`));
    for (const m of detailMarks) expect(editing.page).toContain(m);
});
