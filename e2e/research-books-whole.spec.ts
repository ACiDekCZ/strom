import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, FakeBridge } from './research-bridge.js';

/**
 * The whole book of an archive (spec 105 K6.1–K6.4): in Research for this tree › Books a row per archive of
 * `/status.books.archives` with the segment Yes | No | As the archive's terms say (`POST /books/whole`, only the
 * person's click), what the terms say and the person's word; "N tasks say the other way" with Fix the archive's
 * tasks (N): the preview (what changes, what remains), Fix (`apply` with the preview's stamp), changed meanwhile:
 * read again; Undo. A book's "Download: whole book at once · ZIP" in Faster by downloading and its detail. Without
 * `books.whole` (research 1.39.0): nothing of it; without `books.fix`: the switch without Fix. A fake bridge.
 */

test.use({ timezoneId: 'Europe/Prague' });

const DESKTOP = { width: 1440, height: 900 };
const WHOLE = ['status.parts', 'books', 'books.whole', 'books.fix', 'inbox.zip'];
const HOST = 'archiv-vzorov.example';

function archive(over: Record<string, unknown> = {}): Record<string, unknown> {
    return { host: HOST, name: 'Archiv ve Vzorově', how: 'offered', zip: true, login: false, have: true, own: null, fix: 0, undoable: 0, ...over };
}

function booksStatus(archives: Record<string, unknown>[] = [archive()]): Record<string, unknown> {
    return {
        settings: { minTasks: 5, minTasksOwn: false, minTasksDefault: 5, sameBook: 'no', sameBookOwn: false, sameBookDefault: 'no' },
        list: [
            {
                id: 'B0009', title: 'Matrika Horní Vzorov', folder: 'B0009 Matrika Horní Vzorov',
                archive: { id: 'R0001', name: 'Archiv ve Vzorově' }, access: 'online-free', url: 'https://archiv-vzorov.example/kniha/9',
                tasks: 11, waiting: 0, open: 11, parked: 0, images: 727, onDisk: 0, missing: 727, download: 'range', need: '31-36', needCount: 6, offer: true,
                get: 'whole', whole: { host: HOST, have: true, own: false, zip: true },
            },
        ],
        more: 0,
        archives,
    };
}

const PREVIEW = {
    stamp: 'S1',
    changes: [
        { task: 'T0011', book: 'B0009', to: 'whole', by: 'words', was: 'Stáhnout snímky 31–36.', text: 'Stáhnout celou knihu najednou.' },
        { task: 'T0012', book: 'B0009', to: 'whole', by: 'words', was: 'Stáhnout snímek 40.', text: 'Stáhnout celou knihu najednou.' },
    ],
    left: [{ task: 'T0013', book: 'B0009', why: 'images-unknown' }],
};

async function setup(page: Page, opts: { features?: string[]; archives?: Record<string, unknown>[] } = {}): Promise<FakeBridge> {
    await page.setViewportSize(DESKTOP);
    const b = await fakeBridge(page, {
        features: opts.features ?? WHOLE,
        links: ['send', 'open', 'live', 'app', 'setup', 'book'],
        books: { books: booksStatus(opts.archives), posts: [], whole: { posts: [], fixPosts: [], preview: structuredClone(PREVIEW) } },
    });
    await openResearch(page);
    await poll(page);
    return b;
}

async function openBooks(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!, { group: 'books' }));
    await expect(page.locator('#research-books-group')).toHaveAttribute('open', '');
}

const row = (page: Page) => page.locator(`.research-books-archive[data-archive="${HOST}"]`);
const opt = (page: Page, c: 'yes' | 'no' | 'default') => row(page).locator(`[data-whole="${c}"]`);

test.describe('The whole book of an archive', () => {
    test('without books.whole (research 1.39.0): no archive rows, no download line', async ({ page }) => {
        const b = await setup(page, { features: ['status.parts', 'books'] });
        await openBooks(page);
        await expect(page.locator('#research-books-min')).toBeVisible();
        await expect(page.locator('#research-books-whole')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await page.locator('#ov-sec-waiting .research-overview__urgent-head').click();
        await expect(page.locator('.research-overview__urgent-book[data-book="B0009"]')).toBeVisible();
        await expect(page.locator('.research-overview__book-get')).toHaveCount(0);
        expect(b.books!.whole!.posts).toEqual([]);
    });

    test('the segment: as the terms say, Yes and back, each the person\'s click; the arrows move it', async ({ page }) => {
        const b = await setup(page);
        await openBooks(page);
        await expect(row(page).locator('.research-books-archive-name')).toHaveText('Archiv ve Vzorově');
        await expect(row(page).locator('.research-books-whole-seg')).toHaveAttribute('aria-label', 'Whole book to download: Archiv ve Vzorově');
        await expect(opt(page, 'default')).toHaveAttribute('aria-checked', 'true');
        await expect(row(page).locator('.research-books-whole-facts')).toHaveText('The archive offers the whole book at once (one ZIP file).');
        expect(b.books!.whole!.posts).toEqual([]);
        await opt(page, 'no').click();
        await expect(row(page).locator('.research-stories-note')).toHaveText(/The research confirmed\./);
        await expect(opt(page, 'no')).toHaveAttribute('aria-checked', 'true');
        await expect(row(page).locator('.research-books-whole-facts')).toHaveText(/Set on 1\. 12\. 2026 in the app\.|Set on 12\/1\/2026 in the app\./);
        expect(b.books!.whole!.posts).toEqual([{ archive: HOST, have: false }]);
        // The arrows: the choice before it, written, the focus on it.
        await opt(page, 'no').focus();
        await page.keyboard.press('ArrowLeft');
        await expect(opt(page, 'yes')).toHaveAttribute('aria-checked', 'true');
        await expect(opt(page, 'yes')).toBeFocused();
        await opt(page, 'default').click();
        await expect(opt(page, 'default')).toHaveAttribute('aria-checked', 'true');
        expect(b.books!.whole!.posts).toEqual([{ archive: HOST, have: false }, { archive: HOST, have: true }, { archive: HOST, have: 'default' }]);
        // The research's status after the write says the same.
        await poll(page);
        await expect(opt(page, 'default')).toHaveAttribute('aria-checked', 'true');
        await expect(row(page).locator('.research-books-whole-facts')).not.toContainText('Set on');
    });

    test('the research\'s status lagging behind the switch: the answer stands, no jump back; the status agreeing later', async ({ page }) => {
        const b = await setup(page);
        await openBooks(page);
        b.books!.whole!.lag = true;
        await opt(page, 'no').click();
        await expect(row(page).locator('.research-stories-note')).toHaveText(/The research confirmed\./);
        // A status still with the old state (a new object of it): the segment stays at No.
        b.books!.books = { ...b.books!.books, more: 1 };
        await poll(page);
        await poll(page);
        await expect(opt(page, 'no')).toHaveAttribute('aria-checked', 'true');
        // The status catches up: the same.
        b.books!.books = booksStatus([archive({ have: false, own: { have: false, at: '2026-12-01T10:00:00Z', by: 'app' } })]);
        await poll(page);
        await expect(opt(page, 'no')).toHaveAttribute('aria-checked', 'true');
        await expect(row(page).locator('.research-books-whole-facts')).toContainText('in the app');
    });

    test('busy: said with Try again; gone: said', async ({ page }) => {
        const b = await setup(page);
        await openBooks(page);
        b.books!.whole!.reply = { status: 503, body: { code: 'research.busy', error: 'busy' } };
        await opt(page, 'yes').click();
        await expect(row(page).locator('.research-stories-note')).toContainText('The research is busy right now; nothing changed.');
        await expect(opt(page, 'default')).toHaveAttribute('aria-checked', 'true');
        delete b.books!.whole!.reply;
        await row(page).locator('[data-whole-act="retry"]').click();
        await expect(opt(page, 'yes')).toHaveAttribute('aria-checked', 'true');
        b.books!.whole!.reply = { status: 409, body: { code: 'books.whole.none', error: 'none' } };
        await opt(page, 'no').click();
        await expect(row(page).locator('.research-stories-note')).toHaveText('The archive does not offer the whole book any more.');
    });

    test('Fix the archive\'s tasks: the preview, Escape, Fix with its stamp, Undo', async ({ page }) => {
        const b = await setup(page, { archives: [archive({ own: { have: true, at: '2026-11-30T09:00:00Z', by: 'terminal' }, fix: 2 })] });
        await openBooks(page);
        await expect(row(page).locator('.research-books-whole-hint')).toHaveText('2 waiting tasks of the archive say the other way of downloading.');
        const fix = row(page).locator('[data-whole-act="fix"]');
        await expect(fix).toHaveText('Fix the archive\'s tasks (2)');
        // No mark: a bridge action.
        await expect(fix.locator('.research-open-mark, .ai-badge')).toHaveCount(0);
        await fix.click();
        const preview = row(page).locator('.research-books-whole-preview');
        await expect(preview.locator('.waiting-audit__preview-title')).toHaveText('What changes · 2 tasks');
        await expect(preview.locator('.waiting-audit__preview-title')).toBeFocused();
        await expect(preview.locator('.waiting-audit__chg--fix')).toHaveCount(2);
        await expect(preview.locator('.waiting-audit__chg--fix').first()).toContainText('T0011 · Matrika Horní Vzorov → whole book at once');
        await expect(preview.locator('.research-books-whole-was').first()).toHaveText('Now: Stáhnout snímky 31–36.');
        await expect(preview.locator('.research-books-whole-text').first()).toHaveText('After the fix: Stáhnout celou knihu najednou.');
        await expect(preview.locator('.waiting-audit__remains-title')).toHaveText('What remains');
        await expect(preview.locator('.waiting-audit__chg--left')).toContainText('T0013');
        expect(b.books!.whole!.fixPosts).toEqual([{ archive: HOST, do: 'preview' }]);
        // Escape closes the preview, not the dialog; nothing written.
        await page.keyboard.press('Escape');
        await expect(preview).toHaveCount(0);
        await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
        await expect(fix).toBeFocused();
        await fix.click();
        await preview.locator('[data-whole-act="apply"]').click();
        await expect(row(page).locator('.research-stories-note')).toHaveText(/Fixed: 2 tasks/);
        expect(b.books!.whole!.fixPosts).toEqual([{ archive: HOST, do: 'preview' }, { archive: HOST, do: 'preview' }, { archive: HOST, do: 'apply', stamp: 'S1' }]);
        const undo = row(page).locator('[data-whole-act="undo"]');
        await expect(undo).toHaveText('Undo the fix (2)');
        await expect(undo).toBeFocused();
        await expect(fix).toHaveCount(0);
        await undo.click();
        await expect(row(page).locator('.research-stories-note')).toHaveText(/The fix was undone\./);
        await expect(undo).toHaveCount(0);
        await expect(fix).toHaveText('Fix the archive\'s tasks (2)');
        expect(b.books!.whole!.fixPosts.at(-1)).toEqual({ archive: HOST, do: 'undo' });
    });

    test('Fix and Undo wait while the word is being written: disabled with the saving note, then the preview opens (1201 N3)', async ({ page }) => {
        const b = await setup(page, { archives: [archive({ fix: 2, undoable: 1 })] });
        await openBooks(page);
        let release = (): void => {};
        b.books!.whole!.hold = new Promise<void>(r => { release = r; });
        await opt(page, 'no').click();
        const fix = row(page).locator('[data-whole-act="fix"]');
        const undo = row(page).locator('[data-whole-act="undo"]');
        const note = row(page).locator('.research-stories-note');
        await expect(note).toHaveText('Saving to the research…');
        await expect(fix).toBeDisabled();
        await expect(undo).toBeDisabled();
        // The reason in view and said to a screen reader: the saving note.
        const busyId = await note.getAttribute('id');
        expect(busyId).toBeTruthy();
        await expect(fix).toHaveAttribute('aria-describedby', busyId!);
        await expect(undo).toHaveAttribute('aria-describedby', busyId!);
        // A press meanwhile reads no preview (it would be lost to the answer).
        await fix.click({ force: true });
        expect(b.books!.whole!.fixPosts).toEqual([]);
        release();
        await expect(note).toHaveText(/The research confirmed\./);
        await expect(fix).toBeEnabled();
        await expect(fix).not.toHaveAttribute('aria-describedby', /./);
        await fix.click();
        await expect(row(page).locator('.research-books-whole-preview .waiting-audit__chg--fix')).toHaveCount(2);
        expect(b.books!.whole!.fixPosts).toEqual([{ archive: HOST, do: 'preview' }]);
    });

    test('changed since the preview: read again and said; then fixed with the new stamp', async ({ page }) => {
        const b = await setup(page, { archives: [archive({ fix: 2 })] });
        await openBooks(page);
        await row(page).locator('[data-whole-act="fix"]').click();
        const preview = row(page).locator('.research-books-whole-preview');
        await expect(preview.locator('.waiting-audit__chg--fix')).toHaveCount(2);
        b.books!.whole!.preview = { ...PREVIEW, stamp: 'S2', changes: PREVIEW.changes.slice(0, 1) };
        await preview.locator('[data-whole-act="apply"]').click();
        await expect(preview.locator('.waiting-audit__err')).toHaveText('The tasks changed meanwhile; the preview was loaded again.');
        await expect(preview.locator('.waiting-audit__chg--fix')).toHaveCount(1);
        await preview.locator('[data-whole-act="apply"]').click();
        await expect(row(page).locator('.research-stories-note')).toHaveText(/Fixed: 1 task/);
        expect(b.books!.whole!.fixPosts.map(p => p.stamp ?? p.do)).toEqual(['preview', 'S1', 'preview', 'S2']);
    });

    test('without books.fix: the switch without Fix or Undo', async ({ page }) => {
        await setup(page, { features: ['status.parts', 'books', 'books.whole'], archives: [archive({ fix: 3, undoable: 1 })] });
        await openBooks(page);
        await expect(opt(page, 'default')).toBeVisible();
        await expect(row(page).locator('[data-whole-act]')).toHaveCount(0);
        await expect(row(page).locator('.research-books-whole-hint')).toHaveCount(0);
    });

    test('a book in Faster by downloading: Download and its whole book with Settings…', async ({ page }) => {
        await setup(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await page.locator('#ov-sec-waiting .research-overview__urgent-head').click();
        const book = page.locator('.research-overview__urgent-book[data-book="B0009"]');
        await expect(book.locator('.research-overview__book-get')).toHaveText('Download: whole book at once · ZIP');
        await book.locator('.research-overview__urgent-toggle').click();
        const dl = book.locator('.research-overview__urgent-detail');
        await expect(dl.locator('dt').last()).toHaveText('Whole book');
        await expect(dl.locator('dd').last()).toContainText('can be downloaded (as the archive\'s terms say)');
        await dl.locator('.research-overview__book-whole-settings').click();
        await expect(page.locator('#research-books-group')).toHaveAttribute('open', '');
        await expect(row(page)).toBeVisible();
    });
});
