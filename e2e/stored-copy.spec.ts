/**
 * A file with photos and excerpts opened again (1230): the dialog says the
 * copy in this browser was edited only when starting again from the file
 * would lose something. Invented names only.
 */
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { pathToFileURL } from 'url';
import { openApp, importAsNewTree, card, chooseExportPrivacy, seedBrowseStartSeen } from './helpers.js';

/** Different noise pictures, big enough to be kept in the image pool. */
function pictures(page: Page, count: number): Promise<string[]> {
    return page.evaluate((count) => Array.from({ length: count }, (_, n) => {
        const c = document.createElement('canvas');
        c.width = 120; c.height = 160;
        const g = c.getContext('2d')!;
        let seed = n + 1;
        for (let x = 0; x < 120; x += 8) for (let y = 0; y < 160; y += 8) {
            seed = (seed * 16807) % 2147483647;
            g.fillStyle = `rgb(${seed % 256},${(seed >> 8) % 256},${(seed >> 16) % 256})`;
            g.fillRect(x, y, 8, 8);
        }
        return c.toDataURL('image/jpeg', 0.9);
    }), count);
}

/** The file of a tree with a photo and two excerpts, opened and saved in this browser. */
async function savedGift(page: Page, testInfo: TestInfo): Promise<{ url: string; other: string }> {
    await seedBrowseStartSeen(page);
    await openApp(page);
    const [photo, clip1, clip2, other] = await pictures(page, 4);
    const person = (id: string, firstName: string, more: object) =>
        ({ id, firstName, lastName: 'Ostrovid', gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more });
    await importAsNewTree(page, {
        persons: { a: person('a', 'Oskar', { photo, childIds: ['b'] }), b: person('b', 'Tadeas', { parentIds: ['a'] }) },
        partnerships: {},
        sources: { s1: { id: 's1', title: 'Register 1', excerpts: [{ id: 'x1', dataUrl: clip1 }, { id: 'x2', dataUrl: clip2 }] } },
    }, 'Ostrovid');
    await page.evaluate(() => window.Strom.UI.showExportDialog());
    await page.evaluate(() => window.Strom.UI.exportTargetTreeApp());
    const dialog = page.locator('#export-password-modal');
    await chooseExportPrivacy(dialog, 'full');
    const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('#export-submit-btn').click()]);
    const out = testInfo.outputPath('gift.html');
    await download.saveAs(out);
    const url = pathToFileURL(out).href;
    await page.goto(url);
    await page.locator('#vw-edit-btn').click();
    await copyOpen(page);
    await expect(card(page, 'Oskar')).toBeVisible();
    await flushed(page);
    return { url, other };
}

const flushed = (page: Page) => page.evaluate(() => window.Strom.TreeManager.flush());

/** The copy in this browser is open and its data are read: it can be edited. */
async function copyOpen(page: Page): Promise<void> {
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect.poll(() => page.evaluate(() => !window.Strom.DataManager.isLocked() && !window.Strom.DataManager.isReadOnly()
        && !!window.Strom.DataManager.getPerson('a' as never))).toBe(true);
}

/** The file opened again: the dialog's line on the copy, '' when it says nothing. */
async function openedAgain(page: Page, url: string): Promise<string> {
    await flushed(page);
    await page.goto(url);
    await expect(page.locator('#existing-export-modal')).toBeVisible();
    const note = page.locator('#existing-export-changed');
    return await note.isVisible() ? (await note.textContent())! : '';
}

const goOn = async (page: Page) => {
    await page.getByRole('button', { name: 'Continue in the saved copy' }).click();
    await copyOpen(page);
};

test('photos and excerpts: nothing said after saving or an edit taken back; an edit is said', async ({ page }, testInfo) => {
    const { url } = await savedGift(page, testInfo);
    expect(await openedAgain(page, url)).toBe('');

    await goOn(page);
    await page.evaluate(() => {
        window.Strom.DataManager.updatePerson('a' as never, { firstName: 'Emil' });
        window.Strom.DataManager.undo();
    });
    expect(await openedAgain(page, url)).toBe('');

    // Nothing to lose: replaced without a question.
    await page.getByRole('button', { name: 'Start again from the file…' }).click();
    await expect(page.locator('.toast', { hasText: 'The copy was replaced with the tree from the file' })).toBeVisible();
    await expect(page.locator('#confirmation-modal')).toBeHidden();
    await copyOpen(page);

    await page.evaluate(() => window.Strom.DataManager.updatePerson('a' as never, { firstName: 'Emil' }));
    expect(await openedAgain(page, url)).toMatch(/^The copy was edited .+\.$/);
});

test('a replaced photo, a list and a view of the table are said: starting again would lose them', async ({ page }, testInfo) => {
    const { url, other } = await savedGift(page, testInfo);
    const edits: Array<[string, () => Promise<unknown>]> = [
        ['photo', () => page.evaluate((photo) => window.Strom.DataManager.updatePerson('a' as never, { photo }), other)],
        ['list', () => page.evaluate(() => window.Strom.DataManager.createPersonList({ name: 'Kin', dynamic: false, personIds: ['a' as never] }))],
        ['view', () => page.evaluate(() => window.Strom.DataManager.saveTableView({
            id: 'v1', name: 'Mine', rowType: 'persons', columns: [{ id: 'name' }], pinned: 1, collapsedGroups: [], coverageRow: false,
            filter: { op: 'and', items: [] }, sort: [], updated: '2026-12-27T17:08:00.000Z',
        } as never))],
    ];
    for (const [what, edit] of edits) {
        await openedAgain(page, url);
        await goOn(page);
        await edit();
        expect(await openedAgain(page, url), what).toMatch(/^The copy was edited .+\.$/);
        // Back to the file's state for the next one.
        await page.getByRole('button', { name: 'Start again from the file…' }).click();
        await page.locator('#confirmation-modal #confirm-ok-btn').click();
        await expect(page.locator('.toast', { hasText: 'The copy was replaced with the tree from the file' })).toBeVisible();
        await copyOpen(page);
        expect(await openedAgain(page, url), `${what}: replaced`).toBe('');
    }
});

test('each choice has its description in sight; Esc stays with the file', async ({ page }, testInfo) => {
    const { url } = await savedGift(page, testInfo);
    await openedAgain(page, url);
    const modal = page.locator('#existing-export-modal');
    await expect(modal.locator('button.primary')).toHaveText('Continue in the saved copy');
    await expect(modal.locator('.option-desc')).toHaveText([
        'Opens the tree with all edits.',
        'Shows the tree as it was sent. The copy stays unchanged.',
        'Replaces the copy with the tree from the file.',
    ]);
    for (const d of await modal.locator('.option-desc').all()) await expect(d).toBeVisible();
    // On a phone too the choices keep their order, each over its description.
    for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        const tops = await modal.locator('.existing-choice button, .existing-choice .option-desc').evaluateAll(els => els.map(e => e.getBoundingClientRect().top));
        expect(tops).toHaveLength(6);
        expect(tops, `${width}`).toEqual([...tops].sort((a, b) => a - b));
    }
    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
});

test('until the saved copy is read the file stays read-only: no edit gets lost', async ({ page }, testInfo) => {
    const { url } = await savedGift(page, testInfo);
    await openedAgain(page, url);
    // Reading the copy waits until the test lets it go.
    await page.evaluate(() => {
        const tm = window.Strom.TreeManager;
        const read = tm.getTreeData.bind(tm);
        const w = window as unknown as { __reading?: boolean; __letGo: () => void };
        const gate = new Promise<void>(resolve => { w.__letGo = resolve; });
        tm.getTreeData = async (id) => { w.__reading = true; await gate; return read(id); };
    });
    await page.getByRole('button', { name: 'Continue in the saved copy' }).click();
    await page.waitForFunction(() => (window as unknown as { __reading?: boolean }).__reading);

    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    expect(await page.evaluate(() => window.Strom.DataManager.isReadOnly())).toBe(true);
    await card(page, 'Oskar').click();
    await expect(page.locator('.context-menu')).toBeVisible();
    await expect(page.locator('.context-menu').getByText('Edit', { exact: true })).toBeHidden();
    await page.keyboard.press('Escape');
    // Edit again meanwhile asks nothing anew.
    await page.locator('#vw-edit-btn').click();
    await expect(page.locator('#existing-export-modal')).toBeHidden();

    await page.evaluate(() => (window as unknown as { __letGo: () => void }).__letGo());
    await copyOpen(page);
    await page.evaluate(() => window.Strom.DataManager.updatePerson('a' as never, { firstName: 'Emil' }));
    expect(await openedAgain(page, url)).toMatch(/^The copy was edited .+\.$/);
});
