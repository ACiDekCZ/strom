import { test, expect, Page, Browser, ConsoleMessage } from '@playwright/test';
import { writeFileSync, readFileSync } from 'fs';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'url';
import { openApp, seedTree, card, cardAction, seedResearchPromoSeen, seedWhatsNewSeen, seedSetting, seedBrowseStartSeen } from './helpers.js';

/**
 * View mode (spec 153 §7, §9, §11) in a gift's app and an HTML export: the
 * file opens for reading, Edit saves it in this browser in one click, the
 * export's switch is off at every opening, keys and dropped files change
 * nothing, and a phone has the state sheet and the More sheet's set.
 */

const PEOPLE = {
    jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male' as const, partners: ['eva'], birthDate: '1950-03-01' },
    eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female' as const, partners: ['jan'] },
    petr: { firstName: 'Petr', lastName: 'Novak', gender: 'male' as const, parents: ['jan', 'eva'] },
};

/** Every refused edit in the console: a background writer that ran in View mode (none may). */
function watchRefusals(page: Page): string[] {
    const refused: string[] = [];
    page.on('console', (m: ConsoleMessage) => { if (m.text().includes('[browse-mode] edit refused')) refused.push(m.text()); });
    return refused;
}

/** A gift's app (AppExporter.buildFocusAppBlob, as the gift package writes it) of the seeded tree, saved as a file. */
async function giftApp(page: Page, path: string, sender: boolean): Promise<void> {
    const html = await page.evaluate(async (withSender) => {
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(window.Strom.DataManager.getData(), {
            treeName: 'Novak family',
            ...(withSender ? { senderName: 'Jana Example', senderMessage: 'For the family album.' } : {}),
        });
        return blob.text();
    }, sender);
    expect(html).toContain('"viewMode":true');
    writeFileSync(path, html);
}

/** The file opened in a browser of its own (nothing stored there yet). */
async function openFile(browser: Browser, path: string, size: { width: number; height: number }, start = false): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size, acceptDownloads: true });
    const page = await ctx.newPage();
    await seedResearchPromoSeen(page);
    await seedWhatsNewSeen(page);
    await seedSetting(page, 'fileCopyReminders', false);
    await seedSetting(page, 'onThisDay', false);
    // The recipient's start (1221) only where a test looks at it.
    if (!start) await seedBrowseStartSeen(page);
    await page.goto(pathToFileURL(path).href);
    await expect(page.locator('.person-card').first()).toBeVisible();
    return page;
}

/** Trees with people stored in this browser (a fresh browser has its empty starting tree). */
async function storedTrees(page: Page): Promise<number> {
    return page.evaluate(() => window.Strom.TreeManager.getTrees().filter(t => (t.personCount ?? 0) > 0).length);
}

/** Files dropped on the window, as a drag from the desktop delivers them. */
async function dropFile(page: Page, name: string, content: string): Promise<void> {
    await page.evaluate(([fileName, text]) => {
        const dt = new DataTransfer();
        dt.items.add(new File([text], fileName, { type: 'application/json' }));
        const at = { clientX: 200, clientY: 300, bubbles: true, cancelable: true, dataTransfer: dt };
        const target = document.getElementById('tree-container') ?? document.body;
        target.dispatchEvent(new DragEvent('dragenter', at));
        target.dispatchEvent(new DragEvent('dragover', at));
        (window as unknown as { __overlayShown: boolean }).__overlayShown = !!document.querySelector('#drop-overlay.active');
        target.dispatchEvent(new DragEvent('drop', at));
    }, [name, content]);
    expect(await page.evaluate(() => (window as unknown as { __overlayShown: boolean }).__overlayShown)).toBe(false);
}

test('a gift opens in View mode: the recipient\'s start offers Browse, drops and keys change nothing, Edit saves it here in one click', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    const path = testInfo.outputPath('gift-app.html');
    await giftApp(page, path, true);

    const gift = await openFile(browser, path, { width: 1280, height: 800 }, true);
    const refused = watchRefusals(gift);
    await expect(gift.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await expect(gift.locator('body')).toHaveClass(/\bbrowse-file\b/);
    await expect(gift.locator('#view-mode-banner')).toBeHidden();
    expect(await storedTrees(gift)).toBe(0);

    // The recipient's start (1221): "Add what I know" first and quiet, "Browse" the main button, the sentence under them.
    const welcome = gift.locator('#share-welcome-modal');
    await expect(welcome).toHaveClass(/\bactive\b/);
    await expect(welcome.locator('.modal.sw-start #share-welcome-body')).toBeVisible();
    const buttons = welcome.locator('.share-welcome-buttons > button');
    await expect(buttons.nth(0)).toHaveAttribute('id', 'share-welcome-edit');
    await expect(buttons.nth(0)).toHaveClass(/\bsecondary\b/);
    await expect(buttons.nth(1)).toHaveText('Browse');
    await expect(buttons.nth(1)).toHaveClass(/\bprimary\b/);
    await expect(welcome.locator('#share-welcome-local')).toContainText('Nothing changes here by mistake; changes stay in this browser only.');
    await buttons.nth(1).click();
    await expect(welcome).not.toHaveClass(/\bactive\b/);
    await expect(gift.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    expect(await storedTrees(gift)).toBe(0);

    // A dropped tree file: no overlay, no guide, nothing stored; the notice offers Edit.
    await dropFile(gift, 'other-tree.json', JSON.stringify({ persons: {}, partnerships: {} }));
    const notice = gift.locator('.toast').filter({ hasText: 'The tree does not change in view mode.' });
    await expect(notice).toBeVisible();
    await expect(notice.locator('.toast-action')).toHaveText('Edit');
    await expect(gift.locator('.modal-overlay.active')).toHaveCount(0);
    expect(await storedTrees(gift)).toBe(0);

    // Undo, redo and Delete on a card: nothing changes, nothing is asked.
    await card(gift, 'Petr').focus();
    for (const key of ['Control+z', 'Control+Shift+z', 'Control+y', 'Delete']) await gift.keyboard.press(key);
    await expect(gift.locator('.modal-overlay.active')).toHaveCount(0);
    expect(await storedTrees(gift)).toBe(0);
    await expect(card(gift, 'Petr')).toBeVisible();

    // Edit: one click, no dialog; saved in this browser without View mode, the toast says where the changes stay.
    await gift.locator('#vw-edit-btn').click();
    await expect(gift.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    await expect(gift.locator('.modal-overlay.active')).toHaveCount(0);
    await expect(gift.locator('.toast').filter({ hasText: 'browser' }).first()).toBeVisible();
    expect(await storedTrees(gift)).toBe(1);
    expect(await gift.evaluate(() => window.Strom.DataManager.isReadOnly())).toBe(false);
    expect(refused).toEqual([]);
    await gift.context().close();
});

test('Export → HTML: the View mode switch is off at every opening; a file written with it opens in View mode', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    const dialog = page.locator('#export-password-modal');
    const row = page.locator('#export-view-mode');
    const sw = row.locator('.osw');

    const exportHtml = async (on: boolean, name: string): Promise<string> => {
        await page.evaluate(() => { void window.Strom.UI.exportTargetTreeApp(); });
        await expect(dialog).toHaveClass(/\bactive\b/);
        await expect(row).toBeVisible();
        await expect(row).toContainText('Open in view mode');
        await expect(sw).toHaveAttribute('aria-checked', 'false');
        if (on) {
            await sw.click();
            await expect(sw).toHaveAttribute('aria-checked', 'true');
        }
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-submit-btn').click()]);
        const out = testInfo.outputPath(name);
        await download.saveAs(out);
        return out;
    };

    // Switched on, then cancelled: the next opening has it off again.
    await page.evaluate(() => { void window.Strom.UI.exportTargetTreeApp(); });
    await expect(dialog).toHaveClass(/\bactive\b/);
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveClass(/\bactive\b/);

    const plain = await exportHtml(false, 'plain.html');
    expect(readFileSync(plain, 'utf8')).not.toContain('"viewMode":true');
    const viewing = await exportHtml(true, 'view-mode.html');
    expect(readFileSync(viewing, 'utf8')).toContain('"viewMode":true');
    // Not remembered: off again at the next opening.
    await page.evaluate(() => { void window.Strom.UI.exportTargetTreeApp(); });
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await page.keyboard.press('Escape');

    const file = await openFile(browser, viewing, { width: 1280, height: 800 });
    await expect(file.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await expect(file.locator('#vw-mode-group')).toBeVisible();
    await file.context().close();
});

test('phone 390: the eye opens the state sheet, More has View mode first and only what reads the tree', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    const path = testInfo.outputPath('gift-phone.html');
    await giftApp(page, path, false);

    // The gift on a phone: the eye alone, a 44 px target.
    const gift = await openFile(browser, path, { width: 390, height: 844 });
    const refused = watchRefusals(gift);
    const eye = gift.locator('#vw-state-btn');
    await expect(eye).toBeVisible();
    await expect(gift.locator('#vw-edit-btn')).toBeHidden();
    const box = await eye.boundingBox();
    expect(Math.round(box!.width)).toBeGreaterThanOrEqual(44);
    expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44);
    await eye.click();
    const sheet = gift.locator('.bottom-sheet-menu');
    await expect(sheet.locator('.bottom-sheet-menu-title')).toHaveText('View mode');
    await expect(sheet.locator('.bottom-sheet-menu-title .vw-title-eye')).toHaveCount(1);
    await expect(sheet.locator('.bottom-sheet-quiet')).toHaveText([
        'The tree read-only: no editing, checks or research actions.', 'Changes stay in this browser only.']);
    const edit = sheet.locator('#sheet-browse-edit');
    await expect(edit).toHaveText('Edit');
    expect(Math.round((await edit.boundingBox())!.height)).toBe(44);
    await expect(sheet.locator('#sheet-browse-save')).toBeVisible();
    await expect(sheet.locator('#sheet-browse-online')).toContainText('↗');
    await gift.keyboard.press('Escape');
    await expect(sheet).toHaveCount(0);

    // More in the gift: View mode first, no undo, Tree › or family guide.
    await gift.locator('#bb-view-more').click();
    const more = gift.locator('.bottom-sheet-more');
    await expect(more.locator('.bottom-sheet-items > :first-child')).toHaveAttribute('id', 'sheet-browse');
    await expect(more.locator('#sheet-browse')).toHaveAttribute('aria-checked', 'true');
    await expect(more.locator('#sheet-undo')).toHaveCount(0);
    await expect(more.locator('.bottom-sheet-tree-btn, .bottom-sheet-tree-row')).toHaveCount(0);
    await expect(more.locator('#sheet-overview')).toBeVisible();
    // Statistics to read, a row of its own under the view tiles (§9), as in the own app's View mode.
    const stats = more.locator('#sheet-stats');
    await expect(stats).toBeVisible();
    await expect(more.locator('.bottom-sheet-pair[aria-label="View"] #sheet-stats')).toHaveCount(0);
    await stats.click();
    await expect(gift.locator('#tree-stats-modal')).toBeVisible();
    await gift.evaluate(() => window.Strom.UI.closeTreeStats());

    // Edit in the state sheet: saved here, View mode off.
    await eye.click();
    await gift.locator('#sheet-browse-edit').click();
    await expect(gift.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    expect(await storedTrees(gift)).toBe(1);
    expect(refused).toEqual([]);
    await gift.context().close();

    // The own app on a phone: the row under Undo / Redo turns it on; More then has the reading set.
    await page.setViewportSize({ width: 390, height: 844 });
    const own = watchRefusals(page);
    await page.locator('#bb-view-more').click();
    const ownMore = page.locator('.bottom-sheet-more');
    await expect(ownMore.locator('#sheet-undo')).toBeVisible();
    await expect(ownMore.locator('#sheet-browse')).toHaveAttribute('aria-checked', 'false');
    await ownMore.locator('#sheet-browse').click();
    await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
    await page.locator('#bb-view-more').click();
    await expect(ownMore.locator('.bottom-sheet-items > :first-child')).toHaveAttribute('id', 'sheet-browse');
    await expect(ownMore.locator('#sheet-browse')).toHaveAttribute('aria-checked', 'true');
    for (const id of ['#sheet-ann', '#sheet-lists', '#sheet-family', '#sheet-export', '#sheet-overview', '#sheet-stats']) {
        await expect(ownMore.locator(id)).toHaveCount(1);
    }
    await expect(ownMore.locator('#sheet-undo')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // The own app's state sheet: Edit, no saving here or hosted app.
    await page.locator('#vw-state-btn').click();
    const ownSheet = page.locator('.bottom-sheet-menu');
    await expect(ownSheet.locator('.bottom-sheet-quiet')).toHaveCount(1);
    await expect(ownSheet.locator('#sheet-browse-save')).toHaveCount(0);
    await ownSheet.locator('#sheet-browse-edit').click();
    await expect(page.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
    expect(own).toEqual([]);
});

test('a gift with a source: ⋯ offers Sources to read (§6), in its place after Lists of people', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.evaluate(() => { window.Strom.DataManager.addSource({ title: 'Parish register Example' } as never); });
    const path = testInfo.outputPath('gift-sources.html');
    await giftApp(page, path, false);

    const gift = await openFile(browser, path, { width: 1440, height: 900 });
    const refused = watchRefusals(gift);
    const welcome = gift.locator('#share-welcome-modal');
    if (await welcome.evaluate(el => el.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
    await gift.locator('.actions-menu-btn').click();
    const dropdown = gift.locator('#actions-menu-dropdown');
    await expect(dropdown).toHaveClass(/active/);
    const row = gift.locator('#actions-sources-row');
    await expect(row).toBeVisible();
    const order = await dropdown.evaluate(el => [...el.querySelectorAll<HTMLElement>('#actions-ann-row, #actions-lists-row, #actions-sources-row')]
        .map(r => r.id));
    expect(order).toEqual(['actions-ann-row', 'actions-lists-row', 'actions-sources-row']);
    await row.click();
    const catalog = gift.locator('#sources-modal');
    await expect(catalog).toHaveClass(/\bactive\b/);
    await expect(catalog).toContainText('Parish register Example');
    // To read: no adding, editing or deleting; the entry opens without Edit.
    await expect(catalog.locator('.sources-footer .primary')).toBeHidden();
    await expect(catalog.locator('.source-edit-btn, .source-delete-btn, .source-more-btn')).toHaveCount(0);
    await catalog.locator('.source-row-open').first().click();
    await expect(gift.locator('#source-viewer-modal')).toHaveClass(/\bactive\b/);
    await expect(gift.locator('#source-viewer-edit')).toBeHidden();
    await expect(gift.locator('#source-viewer-same-book')).toBeHidden();
    expect(refused).toEqual([]);
    await gift.context().close();
});

test('an HTML file without View mode keeps ⋯ without Sources', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, PEOPLE, 'Novak family');
    await page.evaluate(() => { window.Strom.DataManager.addSource({ title: 'Parish register Example' } as never); });
    const html = (await page.evaluate(async () => {
        const blob = await window.Strom.AppExporter.buildFocusAppBlob(window.Strom.DataManager.getData(), { treeName: 'Novak family' });
        return blob.text();
    })).replace('"viewMode":true', '"viewMode":false');
    const path = testInfo.outputPath('plain-file.html');
    writeFileSync(path, html);
    const file = await openFile(browser, path, { width: 1440, height: 900 });
    await expect(file.locator('body')).not.toHaveClass(/\bbrowse-file\b/);
    await file.locator('.actions-menu-btn').click();
    await expect(file.locator('#actions-menu-dropdown')).toHaveClass(/active/);
    await expect(file.locator('#actions-lists-row')).toBeVisible();
    await expect(file.locator('#actions-sources-row')).toBeHidden();
    await file.context().close();
});

/** Six generations of couples, one child each: a tree taller than wide. */
const TALL: Record<string, { firstName: string; lastName: string; gender: 'male' | 'female'; partners?: string[]; parents?: string[] }> = (() => {
    const out: Record<string, { firstName: string; lastName: string; gender: 'male' | 'female'; partners?: string[]; parents?: string[] }> = {
        jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male', partners: ['eva'] },
        eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female', partners: ['jan'] },
    };
    let parents = ['jan', 'eva'];
    for (let g = 1; g <= 5; g++) {
        out[`c${g}`] = { firstName: `Child${g}`, lastName: 'Novak', gender: 'male', parents, partners: [`w${g}`] };
        out[`w${g}`] = { firstName: `Wife${g}`, lastName: 'Example', gender: 'female', partners: [`c${g}`] };
        parents = [`c${g}`, `w${g}`];
    }
    return out;
})();

/** No card under the bars fixed over the tree (the file's banner, the focus bar), after Fit to screen. */
async function cardsUnderBars(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const bars = ['#embedded-mode-banner', '#focus-controls'].map(sel => document.querySelector<HTMLElement>(sel))
            .filter((el): el is HTMLElement => !!el && el.getBoundingClientRect().height > 0).map(el => el.getBoundingClientRect());
        return [...document.querySelectorAll<HTMLElement>('#tree-canvas .person-card')].filter(card => {
            const r = card.getBoundingClientRect();
            return bars.some(b => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
        }).map(card => (card.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 30));
    });
}

test('a gift: Fit to screen keeps the top cards out from under the file\'s banner and the focus bar', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, TALL, 'Novak family');
    const path = testInfo.outputPath('gift-tall.html');
    await giftApp(page, path, false);
    const gift = await openFile(browser, path, { width: 1440, height: 900 });
    const welcome = gift.locator('#share-welcome-modal');
    if (await welcome.evaluate(el => el.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
    // The file's banner only while it can be edited (1220): Edit brings it.
    await expect(gift.locator('#embedded-mode-banner')).toBeHidden();
    await gift.locator('#vw-edit-btn').click();
    await expect(gift.locator('#embedded-mode-banner')).toBeVisible();
    // All six generations: the fit set by the height, the top row at the band's top edge.
    await gift.evaluate(async () => {
        await window.Strom.TreeRenderer.setFocus('jan' as never);
        window.Strom.TreeRenderer.setFocusDepth(0, 6);
    });
    await expect.poll(() => gift.locator('#tree-canvas .person-card').count()).toBe(12);
    await gift.evaluate(() => window.Strom.ZoomPan.fitToScreen());
    expect(await cardsUnderBars(gift)).toEqual([]);
    // The banner closed: the focus bar alone.
    await gift.locator('.embedded-mode-close').click();
    await expect(gift.locator('#embedded-mode-banner')).toBeHidden();
    await gift.evaluate(() => window.Strom.ZoomPan.fitToScreen());
    expect(await cardsUnderBars(gift)).toEqual([]);
    await gift.context().close();
});

/** Seven generations above `c7`, one couple each: deeper than the Family view's (3) and the Fan's (5) defaults. */
const DEEP: Record<string, { firstName: string; lastName: string; gender: 'male' | 'female'; partners?: string[]; parents?: string[] }> = (() => {
    const out: Record<string, { firstName: string; lastName: string; gender: 'male' | 'female'; partners?: string[]; parents?: string[] }> = {
        jan: { firstName: 'Jan', lastName: 'Novak', gender: 'male', partners: ['eva'] },
        eva: { firstName: 'Eva', lastName: 'Novakova', gender: 'female', partners: ['jan'] },
    };
    let parents = ['jan', 'eva'];
    for (let g = 1; g <= 7; g++) {
        out[`c${g}`] = { firstName: `Child${g}`, lastName: 'Novak', gender: 'male', parents, ...(g < 7 ? { partners: [`w${g}`] } : {}) };
        if (g < 7) out[`w${g}`] = { firstName: `Wife${g}`, lastName: 'Example', gender: 'female', partners: [`c${g}`] };
        parents = [`c${g}`, `w${g}`];
    }
    return out;
})();

/** The depth steppers on screen (panel, toolbar, phone chips, the Descendants badge) the file's banner covers. */
async function steppersUnderBanner(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const banner = document.getElementById('embedded-mode-banner');
        const b = banner?.getBoundingClientRect();
        if (!b || !b.height) return [];
        return [...document.querySelectorAll<HTMLElement>('.depth-stepper, .focus-chip')].filter(el => {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') return false;
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top) || !hit || !el.contains(hit);
        }).map(el => el.className);
    });
}

test('1220: a gift opens with every ancestor in the Family and the Fan view; the file\'s banner only after Edit, clear of the depth steppers; About tells the storage', async ({ page, browser }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await seedTree(page, DEEP, 'Novak family');
    const ownDepth = await page.evaluate(() => window.Strom.TreeRenderer.getFanGenerations());
    const html = await page.evaluate(async () => {
        const data = { ...window.Strom.DataManager.getData(), defaultPersonId: 'c7' };
        return (await window.Strom.AppExporter.buildFocusAppBlob(data as never, { treeName: 'Novak family' })).text();
    });
    expect(html).toContain('"gift":true');
    const path = testInfo.outputPath('gift-deep.html');
    writeFileSync(path, html);

    for (const width of [1440, 1024, 390]) {
        const gift = await openFile(browser, path, { width, height: width <= 640 ? 844 : 900 });
        const welcome = gift.locator('#share-welcome-modal');
        if (await welcome.evaluate(el => el.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
        await expect(gift.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        const depths = () => gift.evaluate(() => [window.Strom.TreeRenderer.getFocusPersonId(), window.Strom.TreeRenderer.getFocusDepthUp(),
            window.Strom.TreeRenderer.getFanGenerations()]);
        expect(await depths()).toEqual(['c7', 7, 7]);
        // View mode: no banner; About tells the separate storage and leads to stromapp.info.
        await expect(gift.locator('#embedded-mode-banner')).toBeHidden();
        await gift.evaluate(() => window.Strom.UI.showAboutDialog());
        const about = gift.locator('#about-file');
        await expect(about).toBeVisible();
        await expect(about).toContainText('This file has its own separate data storage.');
        await expect(gift.locator('#about-file-go-online')).toHaveAttribute('href', /import=from-file/);
        await gift.locator('#about-file-info').click();
        await expect(gift.locator('#embedded-info-modal')).toHaveClass(/\bactive\b/);
        await expect(gift.locator('#about-modal')).not.toHaveClass(/\bactive\b/);
        await gift.evaluate(() => window.Strom.UI.closeEmbeddedInfoDialog());

        if (width === 1440) {
            // A change lasts until the file is closed, the reader's own Fan setting untouched; the next opening shows all again.
            await gift.evaluate(() => window.Strom.TreeRenderer.setFanGenerations(4));
            expect(await gift.evaluate(() => window.Strom.TreeRenderer.getFanGenerations())).toBe(4);
            expect(await gift.evaluate(() => localStorage.getItem('strom-fan-generations'))).toBeNull();
            const again = await gift.context().newPage();
            await again.goto(pathToFileURL(path).href);
            await expect(again.locator('.person-card').first()).toBeVisible();
            expect(await again.evaluate(() => [window.Strom.TreeRenderer.getFocusDepthUp(), window.Strom.TreeRenderer.getFanGenerations()])).toEqual([7, 7]);
            await again.close();
        }

        // Edit: the banner shows, every depth stepper stays clear of it (Family and Descendants view).
        if (width <= 640) {
            await gift.locator('#vw-state-btn').click();
            await gift.locator('#sheet-browse-edit').click();
        } else {
            await gift.locator('#vw-edit-btn').click();
        }
        await expect(gift.locator('body')).not.toHaveClass(/\bbrowse-mode\b/);
        await expect(gift.locator('#embedded-mode-banner')).toBeVisible();
        await expect.poll(() => steppersUnderBanner(gift)).toEqual([]);
        await gift.evaluate(() => window.Strom.TreeRenderer.setViewMode('descendants'));
        await expect(gift.locator('.descendants-badge')).toBeVisible();
        await expect.poll(() => steppersUnderBanner(gift)).toEqual([]);
        await gift.context().close();
    }
    // The own app: its depths as before.
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getFanGenerations())).toBe(ownDepth);
});

/** The entries of a ZIP (stored or deflated), by path. */
function readZip(buf: Buffer): Map<string, Buffer> {
    const out = new Map<string, Buffer>();
    let eocd = buf.length - 22;
    while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
    if (eocd < 0) throw new Error('not a ZIP');
    const count = buf.readUInt16LE(eocd + 10);
    let at = buf.readUInt32LE(eocd + 16);
    for (let i = 0; i < count; i++) {
        const method = buf.readUInt16LE(at + 10);
        const csize = buf.readUInt32LE(at + 20);
        const nameLen = buf.readUInt16LE(at + 28);
        const extraLen = buf.readUInt16LE(at + 30);
        const commentLen = buf.readUInt16LE(at + 32);
        const local = buf.readUInt32LE(at + 42);
        const name = buf.subarray(at + 46, at + 46 + nameLen).toString('utf8');
        const dataAt = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
        const raw = buf.subarray(dataAt, dataAt + csize);
        out.set(name, method === 8 ? inflateRawSync(raw) : Buffer.from(raw));
        at += 46 + nameLen + extraLen + commentLen;
    }
    return out;
}

/**
 * The fictional Jilmovi: Josef Kedlubna (birth probable, citing a register) and Božena
 * Kedlubnová-Bramborníková, both dead, and their living son Václav, the gift's recipient.
 */
async function seedJilmovi(page: Page, sister = false, wife = false): Promise<void> {
    const P = (id: string, firstName: string, lastName: string, gender: string, extra: Record<string, unknown> = {}) =>
        ({ id, firstName, lastName, gender, isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra });
    const persons = {
        josef: P('josef', 'Josef', 'Kedlubna', 'male', {
            birthDate: '1878-03-14', birthPlace: 'Bělokamen čp. 16', deathDate: '1941-02-02', birthStatus: 'probable',
            partnerships: ['u1'], childIds: ['vaclav'], birthSourceIds: ['s1'],
        }),
        bozena: P('bozena', 'Božena', 'Kedlubnová-Bramborníková', 'female', {
            birthDate: '1881-07-30', birthPlace: 'Lipnovice', deathDate: '1950-01-12', partnerships: ['u1'], childIds: ['vaclav'],
        }),
        vaclav: P('vaclav', 'Václav', 'Kedlubna', 'male', { birthDate: '1962-05-04', parentIds: ['josef', 'bozena'] }),
        // His living sister, whom the gift protects (initials): her birth probable and cited in the author's tree.
        ...(sister ? {
            jaroslava: P('jaroslava', 'Jaroslava', 'Kedlubnová', 'female', {
                birthDate: '1965-09-21', birthPlace: 'Lipnovice', birthStatus: 'probable', birthSourceIds: ['s1'], parentIds: ['josef', 'bozena'],
            }),
        } : {}),
    };
    if (sister) {
        persons.josef.childIds = ['vaclav', 'jaroslava'];
        persons.bozena.childIds = ['vaclav', 'jaroslava'];
    }
    // His living wife (his household: in full, keeping her sources by default), their marriage and births cited.
    if (wife) {
        Object.assign(persons, { hana: P('hana', 'Hana', 'Kedlubnová', 'female', { birthDate: '1964-01-17', birthSourceIds: ['s1'], partnerships: ['u2'] }) });
        Object.assign(persons.vaclav, { partnerships: ['u2'], birthSourceIds: ['s1'] });
    }
    const partnerships = {
        u1: { id: 'u1', person1Id: 'josef', person2Id: 'bozena', childIds: sister ? ['vaclav', 'jaroslava'] : ['vaclav'], status: 'married', startDate: '1903-02-08', startPlace: 'Lipnovice', sourceIds: ['s2'] },
        ...(wife ? { u2: { id: 'u2', person1Id: 'vaclav', person2Id: 'hana', childIds: [], status: 'married', startDate: '1988-06-11', startPlace: 'Lipnovice', sourceIds: ['s2'] } } : {}),
    };
    const sources = {
        s1: { id: 's1', title: 'Matrika narozených Bělokamen 1870–1890' },
        s2: { id: 's2', title: 'Matrika oddaných Lipnovice 1890–1910' },
    };
    await page.evaluate(async ({ persons, partnerships, sources }) => {
        await window.Strom.DataManager.importAsNewTree({ persons, partnerships, sources } as never, 'Jilmovi');
        await window.Strom.TreeRenderer.setFocus('vaclav' as never);
    }, { persons, partnerships, sources });
    await expect(card(page, 'Václav')).toBeVisible();
}

test.describe('a gift\'s "Fact reliability" (spec 167 §4, §5)', () => {
    /** The package for Václav made with the step-4 switch as given; its app saved as a file. */
    async function giftWithReliability(page: Page, on: boolean, path: string, sister = false, othersFull = false, wifeNoDeadSources = false): Promise<Map<string, Buffer>> {
        await page.setViewportSize({ width: 1440, height: 900 });
        await openApp(page);
        await seedJilmovi(page, sister, wifeNoDeadSources);
        await cardAction(page, 'Václav', 'gift-tree');
        const dialog = page.locator('#gift-modal');
        await expect(dialog).toHaveClass(/active/);
        if (othersFull) {
            // The other living in full, their set as by default: no sources (spec 093 K6.5).
            await dialog.locator('#gift-nav [data-step="3"]').click();
            await dialog.locator('[data-gk="others"]').selectOption('full');
            await expect(dialog.locator('[data-gk="osens-sources"]')).toBeEnabled();
            await expect(dialog.locator('[data-gk="osens-sources"]')).not.toBeChecked();
        }
        if (wifeNoDeadSources) {
            // The deceased's sources left out; the household in full keeps its own.
            await dialog.locator('#gift-nav [data-step="3"]').click();
            await dialog.locator('[data-gk="dead-sources"]').uncheck();
            await expect(dialog.locator('[data-gk="dead-sources"]')).not.toBeChecked();
        }
        await dialog.locator('#gift-nav [data-step="4"]').click();
        const row = dialog.locator('.gift-reliability [data-osw-row="gift-reliability"]');
        await expect(row.locator('.osw-t')).toHaveText('Fact reliability');
        // On as Settings › Outputs say.
        const sw = row.locator('.osw');
        await expect(sw).toHaveAttribute('aria-checked', 'true');
        if (!on) {
            await sw.click();
            await expect(dialog.locator('[data-osw="gift-reliability"]')).toHaveAttribute('aria-checked', 'false');
        }
        await dialog.locator('#gift-nav [data-step="6"]').click();
        await expect(dialog.locator('#gift-next')).toHaveText('Create package');
        const downloaded = page.waitForEvent('download', { timeout: 60_000 });
        await dialog.locator('#gift-next').click();
        const download = await downloaded;
        const zip = readZip(readFileSync((await download.path())!));
        const app = [...zip].find(([p]) => p.endsWith('/Family tree (app).html'))![1].toString('utf8');
        const cover = [...zip].find(([p]) => p.endsWith('/Start here.html'))![1].toString('utf8');
        expect(cover.includes('id="znacky"')).toBe(on);
        writeFileSync(path, app);
        return zip;
    }

    /** The app's file opened where Settings switched the marks off: the person card's and the cards'. */
    async function openWithMarksOff(browser: Browser, path: string): Promise<Page> {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await seedResearchPromoSeen(page);
        await seedWhatsNewSeen(page);
        await seedSetting(page, 'fileCopyReminders', false);
        await seedSetting(page, 'onThisDay', false);
        await seedSetting(page, 'reliabilityCard', false);
        // The cards' status mark off too (Settings › Display › Cards).
        await page.addInitScript(() => localStorage.setItem('strom-card-signals', JSON.stringify({ status: false, v: 2 })));
        await page.goto(pathToFileURL(path).href);
        await expect(page.locator('.person-card').first()).toBeVisible();
        const welcome = page.locator('#share-welcome-modal');
        if (await welcome.evaluate(w => w.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
        await expect(page.locator('body')).toHaveClass(/\bbrowse-mode\b/);
        return page;
    }

    test('on: the gift\'s app shows the marks though the reader switched them off; the tip reads, no action', async ({ page, browser }, testInfo) => {
        test.setTimeout(120_000);
        const path = testInfo.outputPath('gift-reliability-on.html');
        await giftWithReliability(page, true, path);
        const gift = await openWithMarksOff(browser, path);
        expect(await gift.evaluate(() => window.Strom.DataManager.fileReliability())).toEqual({ on: true, researchTree: false });
        await expect(card(gift, 'Josef').locator(':scope > .card-status-mark')).toHaveCount(1);
        await gift.evaluate(() => window.Strom.UI.showPersonPage('josef' as never));
        const w = gift.locator('#person-page-modal');
        await expect(w).toBeVisible();
        const pill = w.locator('.pp-facts button[data-fact="birth"]');
        await expect(pill).toHaveAttribute('data-fact-status', 'probable');
        await pill.click();
        const tip = gift.locator('#status-tip');
        await expect(tip).toBeVisible();
        await expect(tip.locator('.st-help')).toBeVisible();
        await expect(tip.locator('.st-acts button, .st-v-btn')).toHaveCount(0);
        await gift.context().close();
    });

    test('off: the gift\'s app has no mark at all', async ({ page, browser }, testInfo) => {
        test.setTimeout(120_000);
        const path = testInfo.outputPath('gift-reliability-off.html');
        await giftWithReliability(page, false, path);
        // The app's data without the statuses (applyReliability), values and citations kept; no envelope key.
        const html = readFileSync(path, 'utf8');
        const head = 'window.STROM_EMBEDDED_DATA = ';
        const at = html.indexOf(head) + head.length;
        const env = JSON.parse(html.slice(at, html.indexOf('</script>', at)).replace(/;\s*$/, '')) as
            { reliability?: unknown; data: { persons: Record<string, Record<string, unknown>> } };
        expect(env.reliability).toBeUndefined();
        expect(env.data.persons.josef.birthStatus).toBeUndefined();
        expect(env.data.persons.josef).toMatchObject({ birthDate: '1878-03-14', birthSourceIds: ['s1'] });
        const gift = await openWithMarksOff(browser, path);
        expect(await gift.evaluate(() => window.Strom.DataManager.fileReliability())).toBeNull();
        await expect(card(gift, 'Josef')).toBeVisible();
        // No card's mark (the hover bubble keeps its words by Settings, spec 066 P4 §5).
        await expect(gift.locator('#tree-canvas .person-card > .card-status-mark')).toHaveCount(0);
        await gift.evaluate(() => window.Strom.UI.showPersonPage('josef' as never));
        const w = gift.locator('#person-page-modal');
        await expect(w).toBeVisible();
        await expect(w.locator('.pp-name')).toContainText('Josef');
        await expect(w.locator('.fact-status, [data-fact-status]')).toHaveCount(0);
        await gift.context().close();
    });

    test('"Full details" for the other living: the gift took her sources, so no mark on her card, in its bubble nor on her pages', async ({ page, browser }, testInfo) => {
        test.setTimeout(120_000);
        const path = testInfo.outputPath('gift-reliability-others-full.html');
        const zip = await giftWithReliability(page, true, path, true, true);
        // Her page in the package under her full name: no pill (no "No source" for a birth the tree cites); Josef's keep theirs.
        const pages = [...zip].filter(([p]) => /\/people\/[^/]+\.html$/.test(p));
        const hers = pages.filter(([p]) => /\/people\/jaroslava-kedlubnova-1965\.html$/.test(p));
        expect(hers, pages.map(([p]) => p).join(', ')).toHaveLength(1);
        expect(hers[0][1].toString('utf8')).not.toContain('data-fact-status');
        expect(hers[0][1].toString('utf8')).not.toContain('No source');
        const his = pages.find(([p]) => /\/people\/josef-kedlubna-[^/]+\.html$/.test(p));
        expect(his?.[1].toString('utf8')).toContain('data-fact-status');
        // The app's envelope lists her; her data in full, without the sources.
        const html = readFileSync(path, 'utf8');
        const head = 'window.STROM_EMBEDDED_DATA = ';
        const at = html.indexOf(head) + head.length;
        const env = JSON.parse(html.slice(at, html.indexOf('</script>', at)).replace(/;\s*$/, '')) as
            { reliability?: { shielded?: string[] }; data: { persons: Record<string, Record<string, unknown>> } };
        expect(env.reliability?.shielded).toEqual(['jaroslava']);
        expect(env.data.persons.jaroslava).toMatchObject({ firstName: 'Jaroslava' });
        expect(env.data.persons.jaroslava.birthSourceIds).toBeUndefined();

        const gift = await openWithMarksOff(browser, path);
        const sister = gift.locator('#tree-canvas .person-card[data-id="jaroslava"]');
        await expect(sister).toBeVisible();
        await expect(card(gift, 'Josef').locator(':scope > .card-status-mark')).toHaveCount(1);
        await expect(sister.locator(':scope > .card-status-mark')).toHaveCount(0);
        await expect(sister.locator('.card-tooltip .tt-status')).toHaveCount(0);
        await gift.evaluate(() => window.Strom.UI.showPersonPage('jaroslava' as never));
        const w = gift.locator('#person-page-modal');
        await expect(w).toBeVisible();
        await expect(w.locator('.pp-name')).toBeVisible();
        await expect(w.locator('.fact-status, [data-fact-status]')).toHaveCount(0);
        await gift.context().close();
    });

    test('the deceased\'s sources left out: the marriage of two living in full lost its sources, so it has no mark; their own facts keep theirs', async ({ page, browser }, testInfo) => {
        test.setTimeout(120_000);
        const path = testInfo.outputPath('gift-reliability-dead-sources-off.html');
        const zip = await giftWithReliability(page, true, path, false, false, true);
        // The package's page of Václav: his birth marked, no mark of the marriage (no "No source" for a cited one).
        const pages = [...zip].filter(([p]) => /\/people\/[^/]+\.html$/.test(p));
        const his = pages.find(([p]) => /\/people\/vaclav-kedlubna-1962\.html$/.test(p));
        expect(his, pages.map(([p]) => p).join(', ')).toBeDefined();
        const page1 = his![1].toString('utf8');
        expect(page1).toContain('data-fact="birth"');
        expect(page1).not.toContain('data-fact="marriage"');
        // The app's envelope lists the couple, not its partners; the couple without its sources, his birth with them.
        const html = readFileSync(path, 'utf8');
        const head = 'window.STROM_EMBEDDED_DATA = ';
        const at = html.indexOf(head) + head.length;
        const env = JSON.parse(html.slice(at, html.indexOf('</script>', at)).replace(/;\s*$/, '')) as
            { reliability?: { shielded?: string[] }; data: { persons: Record<string, Record<string, unknown>>; partnerships: Record<string, Record<string, unknown>> } };
        expect(env.reliability?.shielded).toContain('u2');
        expect(env.reliability?.shielded).not.toContain('vaclav');
        expect(env.reliability?.shielded).not.toContain('hana');
        expect(env.data.partnerships.u2.sourceIds).toBeUndefined();
        expect(env.data.persons.vaclav.birthSourceIds).toEqual(['s1']);

        // In the gift's app: his card keeps its mark, the couple is shielded as the file lists it.
        const gift = await openWithMarksOff(browser, path);
        await expect(card(gift, 'Václav').locator(':scope > .card-status-mark')).toHaveCount(1);
        expect(await gift.evaluate(() => [...(window.Strom.DataManager.fileShielded() ?? [])].sort())).toContain('u2');
        await gift.context().close();
    });

    test('a living person the gift protects: no mark on her card, in its bubble, her page in the app nor her page in the package', async ({ page, browser }, testInfo) => {
        test.setTimeout(120_000);
        const path = testInfo.outputPath('gift-reliability-protected.html');
        const zip = await giftWithReliability(page, true, path, true);
        // Her page in the package (Family pages/people/…): no pill; her father's keep theirs (finding 1 of 1205-app-167-opravy).
        const pages = [...zip].filter(([p]) => /\/people\/[^/]+\.html$/.test(p));
        const hers = pages.filter(([p]) => /\/people\/j-k-1965\.html$/.test(p));
        expect(hers, pages.map(([p]) => p).join(', ')).toHaveLength(1);
        expect(hers[0][1].toString('utf8')).not.toContain('data-fact-status');
        const his = pages.find(([p]) => /\/people\/josef-kedlubna-[^/]+\.html$/.test(p));
        expect(his?.[1].toString('utf8')).toContain('data-fact-status');
        // The app's envelope lists her.
        const html = readFileSync(path, 'utf8');
        const head = 'window.STROM_EMBEDDED_DATA = ';
        const at = html.indexOf(head) + head.length;
        const env = JSON.parse(html.slice(at, html.indexOf('</script>', at)).replace(/;\s*$/, '')) as
            { reliability?: { shielded?: string[] }; data: { persons: Record<string, Record<string, unknown>> } };
        expect(env.reliability?.shielded).toEqual(['jaroslava']);
        expect(env.data.persons.jaroslava).toMatchObject({ firstName: 'J.' });
        expect(env.data.persons.jaroslava.birthStatus).toBeUndefined();

        const gift = await openWithMarksOff(browser, path);
        const sister = gift.locator('#tree-canvas .person-card[data-id="jaroslava"]');
        await expect(sister).toBeVisible();
        await expect(card(gift, 'Josef').locator(':scope > .card-status-mark')).toHaveCount(1);
        await expect(sister.locator(':scope > .card-status-mark')).toHaveCount(0);
        await expect(sister.locator('.card-tooltip .tt-status')).toHaveCount(0);
        await expect(card(gift, 'Josef').locator('.card-tooltip .tt-status')).toHaveCount(1);
        // Her page in the app: no pill; Josef's has his.
        await gift.evaluate(() => window.Strom.UI.showPersonPage('jaroslava' as never));
        const w = gift.locator('#person-page-modal');
        await expect(w).toBeVisible();
        await expect(w.locator('.pp-name')).toBeVisible();
        await expect(w.locator('.fact-status, [data-fact-status]')).toHaveCount(0);
        await gift.evaluate(() => window.Strom.UI.showPersonPage('josef' as never));
        await expect(w.locator('.pp-facts button[data-fact="birth"]')).toHaveAttribute('data-fact-status', 'probable');
        await gift.context().close();
    });
});
