import { test, expect, Locator, Page } from '@playwright/test';
import { readFileSync } from 'fs';
import { decrypt } from '../src/crypto.js';
import { card, chooseExportPrivacy } from './helpers.js';
import { poll } from './research-bridge.js';
import { ExcerptBridge, clipPng, heldGed, setup } from './research-excerpts.js';

/**
 * The images the research left out of its file, in the book and the saved pages (B094): those kept in the app and those
 * loaded while the research runs; how many are missing when it does not. Invented data.
 */

/** Josef (1850–1910) cites S0001 (two crops), Jan (2001, living) S0002 (one). */
const GED = heldGed()
    .replace('1 NAME Jan /Fíšek/', '1 NAME Jan /Fíšek/\n1 BIRT\n2 DATE 2001\n2 SOUR @S0002@')
    .replace('1 NAME Josef /Fíšek/', '1 NAME Josef /Fíšek/\n1 BIRT\n2 DATE 1850\n2 SOUR @S0001@\n1 DEAT\n2 DATE 1910')
    // A family of his own: the book describes him (a child alone is only a name in it).
    .replace('1 FAMC @F0001@', '1 FAMC @F0001@\n1 FAMS @F0002@\n0 @P0004@ INDI\n1 NAME Eva /Malá/\n1 SEX F\n1 FAMS @F0002@')
    .replace('0 @S0001@ SOUR', '0 @F0002@ FAM\n1 HUSB @P0003@\n1 WIFE @P0004@\n0 @S0001@ SOUR')
    .replace('1 NAME Anna /Svobodová/', '1 NAME Anna /Svobodová/\n1 BIRT\n2 DATE 1855\n1 DEAT\n2 DATE 1920');
const data = (clip: string): string => clipPng(clip).split(',')[1];

async function start(page: Page) {
    const r = await setup(page, { ged: GED });
    r.ex.distinct = true;
    return r;
}

async function openSource(page: Page, ref: string, images: number): Promise<void> {
    await page.evaluate((ref) => {
        const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find((s: any) => s.refn === ref) as any;
        window.Strom.UI.showSourceViewer(src.id, null);
    }, ref);
    await expect(page.locator('#source-viewer-modal .viewer-excerpt.is-from-research')).toHaveCount(images);
    await page.evaluate(() => window.Strom.UI.closeSourceViewer());
}

async function dialogOf(page: Page, privacy: 'full' | 'anonymous' = 'full'): Promise<Locator> {
    await page.evaluate(() => window.Strom.UI.showBookDialog());
    const dialog = page.locator('#book-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('[data-preset="research"]').click();
    await dialog.locator(`input[name="book-privacy"][value="${privacy}"]`).check();
    return dialog;
}

async function openBook(page: Page, dialog: Locator): Promise<Page> {
    const [book] = await Promise.all([page.context().waitForEvent('page'), dialog.locator('#book-open').click()]);
    await book.locator('.book-toolbar').waitFor();
    return book;
}

async function savedBook(book: Page): Promise<string> {
    const [download] = await Promise.all([
        book.waitForEvent('download'),
        book.locator('.book-toolbar').getByRole('button', { name: 'Save as HTML' }).click(),
    ]);
    return readFileSync((await download.path())!, 'utf-8');
}

const has = (html: string): string[] => ['C0001', 'C0002', 'C0003'].filter(c => html.includes(data(c)));
/** Nothing in an output says an image is in the research. */
const noMark = (html: string): void => { expect(html).not.toMatch(/imageHeld|heldClips|missing from the output|STROMPOOL/); };

/** The research's answers wait until `go()`. */
function held(ex: ExcerptBridge): () => void {
    let go = (): void => undefined;
    ex.hold = new Promise(resolve => { go = () => resolve(); });
    return () => go();
}

test.describe('the book', () => {
    test('the research runs: its images in the window and in the saved file, the tree unchanged', { tag: '@smoke' }, async ({ page }) => {
        const { ex } = await start(page);
        await openSource(page, 'S0002', 1);
        const book = await openBook(page, await dialogOf(page));
        await expect(book.locator('.book-clip img')).toHaveCount(3);
        await expect(book.locator('.book-images-note')).toHaveCount(0);
        const html = await savedBook(book);
        expect(has(html)).toEqual(['C0001', 'C0002', 'C0003']);
        noMark(html);
        expect(ex.asks.filter(a => a === 'S0002/C0003')).toHaveLength(1);
        expect(await page.evaluate(() => Object.values(window.Strom.DataManager.getData().sources ?? {}).some((s: any) => s.excerpts?.length))).toBe(false);
    });

    test('the standard detail loads one image of a source, a book without images none', async ({ page }) => {
        const { ex } = await start(page);
        const dialog = await dialogOf(page);
        await dialog.locator('[data-preset="family"]').click();
        await dialog.locator('input[name="book-privacy"][value="full"]').check();
        let book = await openBook(page, dialog);
        await expect(book.locator('.pp-fig img').first()).toBeVisible();
        expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0002/C0003']);
        await book.close();
        ex.asks.length = 0;
        const again = await dialogOf(page);
        await again.locator('.book-part[data-part="media"] input').uncheck();
        book = await openBook(page, again);
        await expect(book.locator('.book-clip')).toHaveCount(0);
        expect(ex.asks).toEqual([]);
    });

    test('the research not running: the dialog and the window say how many are missing, neither the file nor the print', async ({ page }) => {
        const { b } = await start(page);
        await openSource(page, 'S0002', 1);
        b.down = true;
        await poll(page);
        const dialog = await dialogOf(page);
        const line = 'The research is not running: 2 source images are missing from the output.';
        await expect(dialog.locator('.book-images-note')).toHaveText(line);
        const book = await openBook(page, dialog);
        await expect(book.locator('.book-images-note')).toHaveText(line);
        await book.emulateMedia({ media: 'print' });
        await expect(book.locator('.book-images-note')).toBeHidden();
        await book.emulateMedia({ media: 'screen' });
        const html = await savedBook(book);
        expect(has(html)).toEqual(['C0003']);
        noMark(html);
    });

    test('an image that does not load is counted', async ({ page }) => {
        const { ex } = await start(page);
        ex.refuse.set('C0002', { status: 500, body: { code: 'x' } });
        const book = await openBook(page, await dialogOf(page));
        await expect(book.locator('.book-images-note')).toHaveText('1 source image did not load and is missing from the output.');
        expect(has(await savedBook(book))).toEqual(['C0001', 'C0003']);
    });

    test('Cancel while the images load: no book', async ({ page }) => {
        const { ex } = await start(page);
        const go = held(ex);
        const dialog = await dialogOf(page);
        const [book] = await Promise.all([page.context().waitForEvent('page'), dialog.locator('#book-open').click()]);
        await expect(book.locator('.bp-k')).toHaveText('Loading source images from the research: 0 of 3');
        const closed = book.waitForEvent('close');
        await page.locator('.toast--progress').getByRole('button', { name: 'Cancel' }).click();
        await closed;
        go();
        await expect(page.locator('.toast--progress')).toHaveCount(0);
    });

    test('a living person protected: the image of the source is neither loaded nor counted', async ({ page }) => {
        const { ex, b } = await start(page);
        const book = await openBook(page, await dialogOf(page, 'anonymous'));
        expect(has(await savedBook(book))).toEqual(['C0001', 'C0002']);
        expect(ex.asks).not.toContain('S0002/C0003');
        await book.close();
        b.down = true;
        await poll(page);
        const dialog = await dialogOf(page, 'anonymous');
        await expect(dialog.locator('.book-images-note')).toBeHidden();
        await dialog.locator('input[name="book-privacy"][value="full"]').check();
        await expect(dialog.locator('.book-images-note')).toHaveText('The research is not running: 1 source image is missing from the output.');
    });
});

test.describe('the saved pages', () => {
    async function pages(page: Page, privacy: 'full' | 'anonymous' = 'full'): Promise<Locator> {
        const dialog = await dialogOf(page, privacy);
        await dialog.locator('[data-output="pages"]').click();
        await expect(dialog.locator('#book-open')).toBeEnabled();
        return dialog;
    }
    async function save(page: Page, dialog: Locator): Promise<string> {
        await dialog.locator('#book-open').click();
        const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('.fp-res-save').click()]);
        return readFileSync((await download.path())!, 'utf-8');
    }

    test('the research runs: loaded into the file with those kept before', { tag: '@smoke' }, async ({ page }) => {
        const { ex } = await start(page);
        await openSource(page, 'S0002', 1);
        const dialog = await pages(page);
        const html = await save(page, dialog);
        expect(has(html)).toEqual(['C0001', 'C0002', 'C0003']);
        noMark(html);
        await expect(dialog.locator('.book-images-note')).toBeHidden();
        expect(ex.asks.filter(a => a === 'S0002/C0003')).toHaveLength(1);
    });

    test('without record excerpts nothing is loaded', async ({ page }) => {
        const { ex } = await start(page);
        const dialog = await pages(page);
        await dialog.locator('[data-clips="none"]').click();
        expect(has(await save(page, dialog))).toEqual([]);
        expect(ex.asks).toEqual([]);
    });

    test('the research not running, then an image that does not load: said in the dialog and with the result', async ({ page }) => {
        const { b, ex } = await start(page);
        b.down = true;
        await poll(page);
        const dialog = await pages(page);
        const line = dialog.locator('.book-images-note');
        await expect(line).toHaveText('The research is not running: 3 source images are missing from the output.');
        // It starts while the dialog is open.
        b.down = false;
        await poll(page);
        await expect(line).toBeHidden();
        ex.refuse.set('C0002', { status: 500, body: { code: 'x' } });
        const html = await save(page, dialog);
        expect(has(html)).toEqual(['C0001', 'C0003']);
        noMark(html);
        await expect(line).toHaveText('1 source image did not load and is missing from the output.');
    });

    test('Cancel while the images load: back to the options', async ({ page }) => {
        const { ex } = await start(page);
        const go = held(ex);
        const dialog = await pages(page);
        await dialog.locator('#book-open').click();
        await expect(dialog.locator('.fp-prog-step')).toHaveText('Loading source images from the research: 0 of 3');
        await dialog.locator('.fp-prog-cancel').click();
        go();
        await expect(dialog.locator('#book-open')).toBeEnabled();
        await expect(card(page, 'Jan')).toBeAttached();
        await expect(dialog.locator('.fp-res-save')).toHaveCount(0);
    });

    test('a living person protected: the image of the source is not loaded', async ({ page }) => {
        const { ex } = await start(page);
        const html = await save(page, await pages(page, 'anonymous'));
        expect(has(html)).toEqual(['C0001', 'C0002']);
        expect(ex.asks).not.toContain('S0002/C0003');
    });
});

test.describe("the person's page", () => {
    async function exportOf(page: Page, first: string): Promise<Locator> {
        await page.evaluate((first) => {
            const p = Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === first) as any;
            window.Strom.UI.showPersonPage(p.id);
        }, first);
        await page.locator('.pp-save').click();
        const dialog = page.locator('.pp-export');
        await expect(dialog).toBeVisible();
        return dialog;
    }
    async function save(page: Page, dialog: Locator): Promise<string> {
        const [download] = await Promise.all([page.waitForEvent('download'), dialog.locator('[data-ppx="save"]').click()]);
        return readFileSync((await download.path())!, 'utf-8');
    }

    test('the research runs: only the images of the page are loaded, into the file', { tag: '@smoke' }, async ({ page }) => {
        const { ex } = await start(page);
        const dialog = await exportOf(page, 'Josef');
        await expect(dialog.locator('[data-ppx-row="images"]')).toContainText('2');
        await expect(dialog.locator('#ppx-research')).toBeHidden();
        expect(ex.asks).toEqual([]);
        const html = await save(page, dialog);
        expect(has(html)).toEqual(['C0001', 'C0002']);
        noMark(html);
        expect(ex.asks).toEqual(['S0001/C0001', 'S0001/C0002']);
    });

    test('without the images nothing is loaded', async ({ page }) => {
        const { ex } = await start(page);
        const dialog = await exportOf(page, 'Josef');
        await dialog.locator('[data-ppx-media="images"]').uncheck();
        expect(has(await save(page, dialog))).toEqual([]);
        expect(ex.asks).toEqual([]);
    });

    test('the research not running: the images kept in the app go in, the dialog says how many are missing', async ({ page }) => {
        const { b } = await start(page);
        await openSource(page, 'S0002', 1);
        b.down = true;
        await poll(page);
        let dialog = await exportOf(page, 'Josef');
        await expect(dialog.locator('#ppx-research')).toHaveText('The research is not running: 2 source images are missing from the output.');
        const html = await save(page, dialog);
        expect(has(html)).toEqual([]);
        noMark(html);
        dialog = await exportOf(page, 'Jan');
        await dialog.locator('input[name="ppx-privacy"][value="full"]').check();
        await expect(dialog.locator('#ppx-research')).toBeHidden();
        expect(has(await save(page, dialog))).toEqual(['C0003']);
    });

    test('an image that does not load: said once the file is saved', async ({ page }) => {
        const { ex } = await start(page);
        ex.refuse.set('C0002', { status: 500, body: { code: 'x' } });
        expect(has(await save(page, await exportOf(page, 'Josef')))).toEqual(['C0001']);
        await expect(page.locator('.toast', { hasText: '1 source image did not load and is missing from the output.' })).toBeVisible();
    });

    test('closed while the images load: no file', async ({ page }) => {
        const { ex } = await start(page);
        const go = held(ex);
        const dialog = await exportOf(page, 'Josef');
        let files = 0;
        page.on('download', () => { files++; });
        await dialog.locator('[data-ppx="save"]').click();
        await expect(dialog.locator('#ppx-research')).toHaveText('Loading source images from the research: 0 of 2');
        await dialog.locator('[data-ppx="close"]').click();
        await expect(dialog).toHaveCount(0);
        go();
        await page.waitForTimeout(300);
        expect(files).toBe(0);
    });

    test('a living person protected: the image of the source is not loaded', async ({ page }) => {
        const { ex } = await start(page);
        const dialog = await exportOf(page, 'Jan');
        await dialog.locator('input[name="ppx-privacy"][value="anonymous"]').check();
        const html = await save(page, dialog);
        expect(has(html)).toEqual([]);
        expect(ex.asks).not.toContain('S0002/C0003');
    });
});

test('Share: the file carries neither the images of the research nor a mark of them', async ({ page }) => {
    const { ex } = await start(page);
    const [download] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => {
        const S = window.Strom;
        return S.AppExporter.exportApp(S.TreeManager.getActiveTreeId(), null, 'full', false, { shared: true });
    })]);
    const file = await download.path();
    const embedded = readFileSync(file!, 'utf-8').match(/window\.STROM_EMBEDDED_DATA = (\{.*?\});?<\/script>/s)![1];
    expect(embedded).toContain('S0001');
    expect(embedded).not.toMatch(/"imageHeld"|"heldClips"/);
    expect(has(embedded)).toEqual([]);
    expect(ex.asks).toEqual([]);
});

test.describe('Export with the images of the research', () => {
    /** The file of the export `what` (JSON, an app, GEDCOM), with `password` sealed. */
    async function exported(page: Page, what: 'exportTargetTreeJSON' | 'exportTargetTreeApp' | 'exportTargetTreeGedcom', password?: string): Promise<string> {
        await page.evaluate((what) => { window.Strom.UI.showExportDialog(); void (window.Strom.UI as any)[what](); }, what);
        const pwd = page.locator('#export-password-modal');
        await expect(pwd.locator('#export-source-images input[value="all"]')).toBeChecked();
        await chooseExportPrivacy(pwd, 'full');
        if (password) {
            await pwd.locator('#export-encrypt-toggle').check();
            await pwd.locator('#export-password-input').fill(password);
            await pwd.locator('#export-password-confirm').fill(password);
        }
        const [download] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        return readFileSync((await download.path())!, 'utf-8');
    }
    const all = ['C0001', 'C0002', 'C0003'];

    // C0003's source is kept in the app before, the others load for the file: each file has the very images.
    for (const [name, what] of [['JSON', 'exportTargetTreeJSON'], ['HTML', 'exportTargetTreeApp']] as const) {
        test(`${name}: every image whole, no reference of the app's storage`, async ({ page }) => {
            const { ex } = await start(page);
            await openSource(page, 'S0002', 1);
            const out = await exported(page, what);
            expect(has(out)).toEqual(all);
            expect(out).not.toMatch(/\\u0000sm:p:[0-9a-f]{40}/);
            expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002', 'S0002/C0003']);
        });
    }

    test('GEDCOM: the images in their sources', async ({ page }) => {
        await start(page);
        await openSource(page, 'S0002', 1);
        const out = (await exported(page, 'exportTargetTreeGedcom')).replace(/\r?\n\d+ CONC /g, '');
        expect(has(out)).toEqual(all);
    });

    test('with a password: the images in the sealed data', async ({ page }) => {
        await start(page);
        await openSource(page, 'S0002', 1);
        const sealed = await exported(page, 'exportTargetTreeJSON', 'secret-pass');
        expect(has(sealed)).toEqual([]);
        const out = await decrypt(JSON.parse(sealed), 'secret-pass');
        expect(has(out)).toEqual(all);
    });
});

test.describe('images gone from the app\'s store meanwhile (another window freed them)', () => {
    async function dropStored(page: Page): Promise<void> {
        await page.evaluate(() => new Promise<void>((resolve, reject) => {
            const open = indexedDB.open('strom-research-images');
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
                const t = open.result.transaction('images', 'readwrite');
                t.objectStore('images').clear();
                t.oncomplete = () => { open.result.close(); resolve(); };
            };
        }));
    }
    async function keptThenGone(page: Page) {
        const r = await start(page);
        await openSource(page, 'S0001', 2);
        await openSource(page, 'S0002', 1);
        await dropStored(page);
        r.ex.asks.length = 0;
        return r;
    }
    async function exportJson(page: Page, choice: 'all' | 'app'): Promise<string> {
        await page.evaluate(() => { window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeJSON(); });
        const pwd = page.locator('#export-password-modal');
        await chooseExportPrivacy(pwd, 'full');
        await page.evaluate(c => window.Strom.UI.setExportSourceImages(c), choice);
        const [json] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        return readFileSync((await json.path())!, 'utf-8');
    }
    const all = ['C0001', 'C0002', 'C0003'];

    for (const choice of ['all', 'app'] as const) {
        test(`the export with "${choice}": loaded again`, async ({ page }) => {
            const { ex } = await keptThenGone(page);
            expect(has(await exportJson(page, choice))).toEqual(all);
            expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002', 'S0002/C0003']);
        });
    }

    test('the export, the research not running: said how many are missing', async ({ page }) => {
        const { b } = await keptThenGone(page);
        b.down = true;
        await poll(page);
        expect(has(await exportJson(page, 'app'))).toEqual([]);
        await expect(page.getByText('3 images did not load and are not in the file.').first()).toBeVisible();
    });

    test('the book: loaded again for its window, and for the file saved from it later', async ({ page }) => {
        const { b, ex } = await keptThenGone(page);
        const book = await openBook(page, await dialogOf(page));
        await expect(book.locator('.book-clip img')).toHaveCount(3);
        expect(ex.asks.length).toBe(3);
        await dropStored(page);
        expect(has(await savedBook(book))).toEqual(all);
        expect(ex.asks.length).toBe(6);
        await dropStored(page);
        b.down = true;
        await poll(page);
        expect(has(await savedBook(book))).toEqual([]);
        await expect(book.locator('.book-images-note')).toHaveText('The research is not running: 3 source images are missing from the output.');
    });

    test('the saved pages and the page of a person', async ({ page }) => {
        const { ex } = await keptThenGone(page);
        const dialog = await dialogOf(page);
        await dialog.locator('[data-output="pages"]').click();
        await dialog.locator('#book-open').click();
        const [pages] = await Promise.all([page.waitForEvent('download'), dialog.locator('.fp-res-save').click()]);
        expect(has(readFileSync((await pages.path())!, 'utf-8'))).toEqual(all);
        await dropStored(page);
        ex.asks.length = 0;
        await page.evaluate(() => {
            window.Strom.UI.closeBookDialog();
            const p = Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Josef') as any;
            window.Strom.UI.showPersonPage(p.id);
        });
        await page.locator('.pp-save').click();
        const [person] = await Promise.all([page.waitForEvent('download'), page.locator('.pp-export [data-ppx="save"]').click()]);
        expect(has(readFileSync((await person.path())!, 'utf-8'))).toEqual(['C0001', 'C0002']);
        expect(ex.asks.sort()).toEqual(['S0001/C0001', 'S0001/C0002']);
    });
});

test('an image kept in the app is shown from its store after the app is opened again', async ({ page }) => {
    const { ex } = await start(page);
    await openSource(page, 'S0002', 1);
    await page.reload();
    await page.waitForFunction(() => Object.keys(window.Strom?.DataManager?.getData()?.sources ?? {}).length > 0);
    await page.evaluate(() => {
        const src = Object.values(window.Strom.DataManager.getData().sources ?? {}).find((s: any) => s.refn === 'S0002') as any;
        window.Strom.UI.showSourceViewer(src.id, null);
    });
    const img = page.locator('#source-viewer-modal .viewer-excerpt.is-from-research img').first();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBeGreaterThan(0);
    expect(ex.asks).toEqual(['S0002/C0003']);
});

test.describe('an image in the research\'s file beside those it left out', () => {
    // C0001 came in the file, C0002 is only in the research.
    const PART = GED.replace('2 _STROM_CLIP C0001\n', '')
        .replace('1 _STROM_IMG_OMITTED scope', ['1 OBJE', '2 FORM png', '2 _STROM_KIND excerpt', '2 _STROM_CLIP C0001', `2 FILE ${clipPng('C0001')}`, '1 _STROM_IMG_OMITTED scope'].join('\n'));
    const josefOnly = ['C0001', 'C0002'];
    async function begin(page: Page) {
        const r = await setup(page, { ged: PART });
        r.ex.distinct = true;
        return r;
    }

    test('the book and the saved pages: each once, only the missing one loaded', async ({ page }) => {
        const { ex } = await begin(page);
        const dialog = await dialogOf(page);
        const book = await openBook(page, dialog);
        await expect(book.locator('.book-clip img')).toHaveCount(3);
        expect(has(await savedBook(book))).toEqual(['C0001', 'C0002', 'C0003']);
        expect(ex.asks.sort()).toEqual(['S0001/C0002', 'S0002/C0003']);
        await book.close();
        const again = await dialogOf(page);
        await again.locator('[data-output="pages"]').click();
        await again.locator('#book-open').click();
        const [download] = await Promise.all([page.waitForEvent('download'), again.locator('.fp-res-save').click()]);
        expect(has(readFileSync((await download.path())!, 'utf-8'))).toEqual(['C0001', 'C0002', 'C0003']);
    });

    test("the person's page and the export", async ({ page }) => {
        const { ex } = await begin(page);
        await page.evaluate(() => {
            const p = Object.values(window.Strom.DataManager.getData().persons).find((p: any) => p.firstName === 'Josef') as any;
            window.Strom.UI.showPersonPage(p.id);
        });
        await page.locator('.pp-save').click();
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('.pp-export [data-ppx="save"]').click()]);
        expect(has(readFileSync((await download.path())!, 'utf-8'))).toEqual(josefOnly);
        expect(ex.asks).toEqual(['S0001/C0002']);
        await page.evaluate(() => { window.Strom.UI.closePersonPage?.(); window.Strom.UI.showExportDialog(); void window.Strom.UI.exportTargetTreeJSON(); });
        const pwd = page.locator('#export-password-modal');
        await chooseExportPrivacy(pwd, 'full');
        const [json] = await Promise.all([page.waitForEvent('download'), pwd.locator('#export-submit-btn').click()]);
        const tree = JSON.parse(readFileSync((await json.path())!, 'utf-8'));
        const found: string[] = [];
        JSON.stringify(tree, (k, v) => { if (k === 'dataUrl') found.push(v); return v; });
        expect(found.sort()).toEqual([clipPng('C0001'), clipPng('C0002'), clipPng('C0003')].sort());
    });
});
