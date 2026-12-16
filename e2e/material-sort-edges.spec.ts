import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE,
    type FakeBridge, type FakeMaterial, type FakeMaterialFile,
} from './research-bridge.js';

/**
 * Sorting with the agent at its edges (spec 102 §11, §12): the research not
 * running (the strip off, its action said and not done), a read-only tree
 * (the state alone, no Delete permanently), an older research without runs
 * of batches (the next 50 only, said so) and a tablet (the dialog and the
 * proposal window without a sideways scroll). Invented data.
 */

const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Aaro Quellmoser (1898–1960)', P0002: 'Ilsa Talvanenová (1901–1980)' };
const SORT = [...MATERIAL_FEATURES, 'material.edit', 'material.sort'];
const RUN = [...SORT, 'material.sortRun', 'material.left', 'material.sourceOf'];
const BATCH = { id: 'b-12345678', name: 'Krabice z půdy Ostrovid', at: '2026-11-10T09:00:00Z' };

const win = (page: Page) => page.locator('#materials-modal');
const strip = (page: Page) => win(page).locator('.mw-sort--top');
const sortDialog = (page: Page) => page.locator('.mdlg--sort');
const proposal = (page: Page) => page.locator('#material-sort-proposal');
const photos = (n: number): FakeMaterialFile[] => Array.from({ length: n }, (_, i) => materialFile(100 + i, {
    batch: BATCH.id, name: `Quellmoser-Talvanen_Ostrovid_svatba-${1900 + i}.jpg`, path: `Ostrovid/${String(i).padStart(4, '0')}.jpg`,
}));

async function setup(page: Page, opts: { features?: string[]; files?: FakeMaterialFile[]; init?: Partial<FakeMaterial> } = {}): Promise<{ bridge: FakeBridge; material: FakeMaterial }> {
    const material = fakeMaterial({ files: opts.files ?? photos(5), batches: [BATCH], people: PEOPLE, ...(opts.init ?? {}) });
    const bridge = await fakeBridge(page, { accepts: MEDIA_ACCEPTS, features: opts.features ?? SORT, material, treeGed: researchGed() });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await poll(page);
    return { bridge, material };
}

async function openWindow(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await expect(win(page)).toBeVisible();
    await expect(win(page).locator('.mw-canvas .mw-tile').first()).toBeVisible();
}

/** Elements inside `el` wider than their box and not cut with an ellipsis, and the box's own sideways scroll. */
async function sideways(page: Page, selector: string): Promise<{ own: number; wide: number; right: number }> {
    return page.locator(selector).evaluate((el) => ({
        own: el.scrollWidth - el.clientWidth,
        wide: [...el.querySelectorAll('*')].filter((x) => {
            const e = x as HTMLElement;
            const s = getComputedStyle(e);
            return e.clientWidth > 0 && e.scrollWidth > e.clientWidth + 1 && s.textOverflow !== 'ellipsis' && s.overflowX !== 'visible';
        }).length,
        right: el.getBoundingClientRect().right,
    }));
}

test.describe('Sorting with the agent at its edges (spec 102 §12)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the research not running: the strip off, Sort with the agent said and not done; running again, it is offered', async ({ page }) => {
        const { bridge, material } = await setup(page);
        await openWindow(page);
        await expect(strip(page)).toHaveAttribute('data-state', 'A');
        await expect(strip(page)).not.toHaveClass(/is-off/);
        bridge.down = true;
        await poll(page);
        await expect(strip(page)).toHaveClass(/is-off/);
        const go = strip(page).locator('[data-sort="sort"]');
        await expect(go).toHaveAttribute('aria-disabled', 'true');
        await expect(go).toHaveAttribute('title', 'Sorting with the agent works while the research runs.');
        await expect(strip(page).locator('.mw-sort-note')).toHaveText('Sorting with the agent works while the research runs.');
        await go.click({ force: true });
        await expect(sortDialog(page)).toHaveCount(0);
        bridge.down = false;
        await poll(page);
        await expect(strip(page)).not.toHaveClass(/is-off/);
        await expect(strip(page).locator('[data-sort="sort"]')).not.toHaveAttribute('aria-disabled', 'true');
        expect(material.sorts ?? []).toHaveLength(0);
    });

    test('a read-only tree: the state alone with its sentence, no action; Delete permanently nowhere', async ({ page }) => {
        const { material } = await setup(page, { features: [...SORT, 'material.delete'] });
        await page.evaluate(() => { window.Strom.DataManager.isReadOnly = () => true; });
        await openWindow(page);
        await expect(strip(page)).toHaveAttribute('data-state', 'A');
        await expect(strip(page)).toHaveClass(/is-off/);
        await expect(strip(page).locator('.mw-sort-note')).toHaveText('The tree is read-only.');
        await expect(strip(page).locator('button')).toHaveCount(0);
        await win(page).locator('.mw-canvas .mw-tile').first().click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        await expect(page.locator('#image-viewer-panel .mv-act[data-action="delete"]')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('#attachment-overlay')).not.toHaveClass(/active/);
        await win(page).locator('[data-mw="select"]').click();
        await win(page).locator('.mw-canvas .mw-tile').first().click();
        await win(page).locator('[data-mw="sel-more"]').click();
        await expect(page.locator('.mw-pop-selMenu [data-action]').first()).toBeVisible();
        await expect(page.locator('.mw-pop-selMenu [data-action="sel-delete"]')).toHaveCount(0);
        expect(material.deletes ?? []).toHaveLength(0);
        expect(material.sorts ?? []).toHaveLength(0);
    });

    test('an older research without runs of batches: after a proposal closed, Sort the next 50… and why', async ({ page }) => {
        const files = photos(120);
        const { material } = await setup(page, {
            files,
            init: { sortProposals: [{ id: files[0].id, title: 'Svatba Quellmoser 1924', links: [{ type: 'person', ref: 'P0001' }], why: 'A veil', sure: 'high' }] },
        });
        await openWindow(page);
        await strip(page).locator('[data-sort="sort"]').click();
        await expect(sortDialog(page).locator('.mdlg-title')).toHaveText('Sort with the agent · 50 files');
        await sortDialog(page).locator('.mdlg-sort-go').click();
        await expect(strip(page)).toHaveAttribute('data-state', 'D');
        await strip(page).locator('[data-sort="close-proposal"]').click();
        await page.locator('.msp-close-go').click();
        await expect(strip(page)).toHaveAttribute('data-state', 'E');
        // The 49 the agent left unassigned are not sent again (its one proposal closed unwritten stays unsorted): 71 left, 50 at once.
        await expect(strip(page).locator('.mw-sort-what')).toHaveText('Done: 0 handled · 49 unassigned · 71 unsorted left');
        await expect(strip(page).locator('.mw-sort-note')).toHaveText('The agent takes at most 50 files at once. A newer version of the research sorts in batches.');
        const next = strip(page).locator('[data-sort="next"]');
        await expect(next).toContainText('Sort the next 50…');
        await expect(next.locator('.research-ai-badge')).toHaveCount(1);
        await next.click();
        await expect(sortDialog(page).locator('.mdlg-title')).toHaveText('Sort with the agent · 50 files');
        await sortDialog(page).locator('.mdlg-sort-go').click();
        await expect.poll(() => material.sorts?.length).toBe(2);
        expect(material.sorts![1].ids as string[]).toHaveLength(50);
        // Never one the agent left unassigned (the closed proposal's own file stays unsorted and may go again).
        const left = (material.sorts![0].ids as string[]).filter(id => id !== files[0].id);
        expect((material.sorts![1].ids as string[]).filter(id => left.includes(id))).toEqual([]);
    });
});

test.describe('Sorting with the agent on a tablet (spec 102 §11)', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('the dialog of 1,500 files and the proposal window in German: nothing scrolls sideways', async ({ page }) => {
        await setup(page, { features: RUN, files: photos(1500) });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openWindow(page);
        await strip(page).locator('[data-sort="sort"]').click();
        await expect(sortDialog(page).locator('.mdlg-title')).toHaveText('Mit dem Agenten sortieren · 1.500 Dateien');
        let fit = await sideways(page, '.mdlg--sort');
        expect(fit.own).toBeLessThanOrEqual(0);
        expect(fit.wide).toBe(0);
        expect(fit.right).toBeLessThanOrEqual(1024);
        await page.keyboard.press('Escape');
        await expect(sortDialog(page)).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.setLanguage('en' as never));
    });

    test('the proposal window in German: nothing scrolls sideways', async ({ page }) => {
        const files = photos(3);
        await setup(page, {
            files,
            init: { sortProposals: [{ id: files[0].id, title: 'Hochzeit von Aaro Quellmoser und Ilsa Talvanenová in Ostrovid 1924', kind: 'photo',
                links: [{ type: 'person', ref: 'P0001' }, { type: 'back', ref: files[1].id }, { type: 'portrait', ref: 'P0002' }], why: 'Ein Schleier und ein Blumenstrauß', sure: 'high' }] },
        });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openWindow(page);
        await strip(page).locator('[data-sort="sort"]').click();
        await sortDialog(page).locator('.mdlg-sort-go').click();
        await expect(strip(page)).toHaveAttribute('data-state', 'D');
        await strip(page).locator('[data-sort="open"]').click();
        await expect(proposal(page).locator('.msp-row')).toHaveCount(1);
        await expect(proposal(page).locator('.msp-chip[data-chip="back"]')).toBeVisible();
        const fit = await sideways(page, '#material-sort-proposal');
        expect(fit.own).toBeLessThanOrEqual(0);
        expect(fit.wide).toBe(0);
        expect(fit.right).toBeLessThanOrEqual(1024);
    });
});

test.describe('Settled files: a file of a house, Don’t sort (1216)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    const tile = (page: Page, name: string) => win(page).locator('.mw-canvas .mw-tile', { hasText: name });
    const chip = (page: Page) => win(page).locator('.mw-toggle[data-mw="nosort"]');
    const act = (page: Page, id: string) => page.locator(`#image-viewer-panel .mv-act[data-action="${id}"]`);

    test('a house’s photo the research saved is not unsorted: not in the strip, not in the dialog, not sent', async ({ page }) => {
        const house = materialFile(200, { batch: BATCH.id, path: 'Ostrovid/Belokamen-16_letecky-snimek.jpg', name: 'Belokamen-16_letecky-snimek.jpg',
            from: 'research', houses: [{ key: 'belokamen|16', id: 'A0001' }] });
        const { material } = await setup(page, { features: [...SORT, 'material.houses'], files: [...photos(3), house] });
        await openWindow(page);
        await expect(tile(page, 'Belokamen-16')).toBeVisible();
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('3 files without title or person');
        // Its detail offers no Don't sort (it is settled); a photo's does, without a mark (it stays in the app).
        await tile(page, 'Belokamen-16').click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        await expect(page.locator('#image-viewer-panel .mv-act').first()).toBeVisible();
        await expect(act(page, 'noSort')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await strip(page).locator('[data-sort="sort"]').click();
        const d = sortDialog(page);
        await expect(d.locator('.mdlg-title')).toHaveText('Sort with the agent · 3 files');
        await expect(d.locator('.mdlg-scope[data-scope="all"] .mdlg-scope-n')).toHaveText('3');
        await expect(d.locator('.mdlg-left')).toBeHidden();
        await d.locator('.mdlg-sort-go').click();
        await expect.poll(() => material.sorts?.length).toBe(1);
        expect(material.sorts![0].ids as string[]).not.toContain(house.id);
        expect(material.sorts![0].ids as string[]).toHaveLength(3);
    });

    test('Don’t sort in the detail and for a selection: its chip, the dialog’s line, Sort again; it outlives a reload', async ({ page }) => {
        const files = photos(5);
        const name = (i: number) => files[i].name;
        const { material } = await setup(page, { files });
        await openWindow(page);
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('5 files without title or person');
        await expect(chip(page)).toHaveCount(0);

        // The detail: Don't sort, no AI badge nor terminal mark; Sort again takes its place (and the focus).
        await tile(page, name(0)).click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        const noSort = act(page, 'noSort');
        await expect(noSort).toHaveText('Don’t sort');
        await expect(noSort.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await noSort.click();
        await expect(page.locator('.toast', { hasText: 'The file will not be sorted.' })).toBeVisible();
        await expect(act(page, 'sortAgain')).toHaveText('Sort again');
        await expect(act(page, 'sortAgain')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.locator('#attachment-overlay')).not.toHaveClass(/active/);
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('4 files without title or person');
        await expect(chip(page)).toHaveText('Don’t sort · 1');

        // A selection: two more, from the selection's ⋯.
        await win(page).locator('[data-mw="select"]').click();
        await tile(page, name(1)).click();
        await tile(page, name(2)).click();
        await win(page).locator('[data-mw="sel-more"]').click();
        const row = page.locator('.mw-pop-selMenu [data-action="sel-nosort"]');
        await expect(row).toHaveText('Don’t sort');
        await expect(row.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await row.click();
        await expect(page.locator('.toast', { hasText: '2 files will not be sorted.' })).toBeVisible();
        await expect(chip(page)).toHaveText('Don’t sort · 3');
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('2 files without title or person');
        // The chip shows them.
        await chip(page).click();
        await expect(win(page).locator('.mw-canvas .mw-tile')).toHaveCount(3);
        await chip(page).click();
        await expect(win(page).locator('.mw-canvas .mw-tile')).toHaveCount(5);

        // The dialog: among what is not sent, the line of its own; the rest as before.
        await strip(page).locator('[data-sort="sort"]').click();
        const d = sortDialog(page);
        await expect(d.locator('.mdlg-title')).toHaveText('Sort with the agent · 2 files');
        await expect(d.locator('.mdlg-sub')).toHaveText('2 files without title or person');
        await expect(d.locator('.mdlg-scope[data-scope="all"] .mdlg-scope-n')).toHaveText('5');
        await expect(d.locator('.mdlg-left-sum')).toHaveText('3 not sent: 3 don’t sort');
        await d.locator('.mdlg-left-toggle').click();
        await expect(d.locator('.mdlg-left-list')).toContainText('3 marked “Don’t sort”');
        await page.keyboard.press('Escape');
        await expect(d).toHaveCount(0);

        // A reload: still marked (this browser keeps it with the tree's research state).
        await page.reload();
        await expect(page.locator('.person-card').first()).toBeVisible();
        await poll(page);
        await openWindow(page);
        await expect(chip(page)).toHaveText('Don’t sort · 3');
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('2 files without title or person');

        // Sort again for the three: the chip goes, all five are unsorted and sent.
        await chip(page).click();
        await win(page).locator('[data-mw="select"]').click();
        for (const i of [0, 1, 2]) await tile(page, name(i)).click();
        await win(page).locator('[data-mw="sel-more"]').click();
        await page.locator('.mw-pop-selMenu [data-action="sel-sortagain"]').click();
        await expect(page.locator('.toast', { hasText: '3 files will be sorted again.' })).toBeVisible();
        await expect(chip(page)).toHaveCount(0);
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('5 files without title or person');
        await strip(page).locator('[data-sort="sort"]').click();
        await sortDialog(page).locator('.mdlg-sort-go').click();
        await expect.poll(() => material.sorts?.length).toBe(1);
        expect(material.sorts![0].ids as string[]).toHaveLength(5);
    });
});

test.describe('Don’t sort kept in the research (1216, material.noSort)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    const NO_SORT = [...SORT, 'material.noSort'];
    const tile = (page: Page, name: string) => win(page).locator('.mw-canvas .mw-tile', { hasText: name });
    const chip = (page: Page) => win(page).locator('.mw-toggle[data-mw="nosort"]');
    const act = (page: Page, id: string) => page.locator(`#image-viewer-panel .mv-act[data-action="${id}"]`);
    /** This browser's own Don't sort of the tree (ResearchAutoState.noSort), as stored. */
    const localMarks = (page: Page) => page.evaluate(() => {
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i)!;
            if (k.startsWith('strom-research-auto:')) {
                const v = JSON.parse(localStorage.getItem(k) ?? '{}') as { noSort?: Record<string, string> };
                if (v.noSort) return Object.keys(v.noSort);
            }
        }
        return [];
    });
    const reload = async (page: Page) => {
        await page.reload();
        await expect(page.locator('.person-card').first()).toBeVisible();
        await poll(page);
    };

    test('with the gate: Don’t sort and Sort again are written by the research’s edit; its state after a reload; a refusal changes nothing', async ({ page }) => {
        const files = photos(4);
        const name = (i: number) => files[i].name;
        const { material } = await setup(page, { features: NO_SORT, files });
        await openWindow(page);
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('4 files without title or person');

        // The detail: Don't sort goes through the bridge (no mark), the research keeps it.
        await tile(page, name(0)).click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        const noSort = act(page, 'noSort');
        await expect(noSort.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await noSort.click();
        await expect(page.locator('.toast', { hasText: 'The file will not be sorted.' })).toBeVisible();
        await expect(act(page, 'sortAgain')).toBeFocused();
        expect(material.edits).toEqual([{ ids: [files[0].id], noSort: true }]);
        expect(material.files[0].noSort).toBe(true);
        await page.keyboard.press('Escape');
        await expect(chip(page)).toHaveText('Don’t sort · 1');
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('3 files without title or person');
        expect(await localMarks(page)).toEqual([]);

        // Marked on another device: the research's list says it.
        material.files[1].noSort = true;
        await reload(page);
        await openWindow(page);
        await expect(chip(page)).toHaveText('Don’t sort · 2');
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('2 files without title or person');

        // Sort again for the selection: one edit with noSort false.
        await chip(page).click();
        await win(page).locator('[data-mw="select"]').click();
        for (const i of [0, 1]) await tile(page, name(i)).click();
        await win(page).locator('[data-mw="sel-more"]').click();
        await page.locator('.mw-pop-selMenu [data-action="sel-sortagain"]').click();
        await expect(page.locator('.toast', { hasText: '2 files will be sorted again.' })).toBeVisible();
        expect(material.edits!.at(-1)).toEqual({ ids: [files[0].id, files[1].id], noSort: false });
        await expect(chip(page)).toHaveCount(0);
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('4 files without title or person');

        // A refusal: said as an edit's, the file stays unmarked.
        material.readonly = true;
        await tile(page, name(2)).click();
        await expect(page.locator('#attachment-overlay')).toHaveClass(/active/);
        await act(page, 'noSort').click();
        await expect(page.locator('.toast', { hasText: 'The research cannot be written to right now.' })).toBeVisible();
        await expect(act(page, 'noSort')).toBeVisible();
        await expect(act(page, 'sortAgain')).toHaveCount(0);
        expect(material.files[2].noSort).toBeUndefined();
        expect(await localMarks(page)).toEqual([]);
    });

    test('this browser’s Don’t sort goes into the research once the gate is there, then the memory goes', async ({ page }) => {
        const files = photos(4);
        const name = (i: number) => files[i].name;
        const { bridge, material } = await setup(page, { files });
        // An older research: marked in this browser only (as before).
        await openWindow(page);
        await win(page).locator('[data-mw="select"]').click();
        for (const i of [0, 2]) await tile(page, name(i)).click();
        await win(page).locator('[data-mw="sel-more"]').click();
        await page.locator('.mw-pop-selMenu [data-action="sel-nosort"]').click();
        await expect(chip(page)).toHaveText('Don’t sort · 2');
        expect(await localMarks(page)).toEqual([files[0].id, files[2].id]);
        expect(material.edits ?? []).toEqual([]);

        // The research learns to keep it: one edit with both, the memory gone, the chip as before.
        bridge.features = [...(bridge.features ?? []), 'material.noSort'];
        await reload(page);
        await expect.poll(() => material.edits?.length ?? 0).toBe(1);
        expect(material.edits![0]).toEqual({ ids: [files[0].id, files[2].id], noSort: true });
        await expect.poll(() => localMarks(page)).toEqual([]);
        await openWindow(page);
        await expect(chip(page)).toHaveText('Don’t sort · 2');
        await expect(strip(page).locator('.mw-sort-text')).toHaveText('2 files without title or person');
        // Once only: another load sends nothing.
        await reload(page);
        await openWindow(page);
        await expect(chip(page)).toHaveText('Don’t sort · 2');
        expect(material.edits).toHaveLength(1);
    });
});
