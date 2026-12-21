import { test, expect, Page } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { openApp, card, cardAction, seedBrowseStartSeen, seedResearchPromoSeen, seedSetting, seedWhatsNewSeen } from './helpers.js';

/**
 * Give a family tree… → step 4 → cards "Custom…" (1221 E551): the package's
 * own card settings on a screen of their own — the panel of Settings › Person
 * card (type, photo, details, look) over the guide's state. The package's app
 * opens with exactly them (the type, the details and their look, the photo);
 * the app's own card settings never change; a protected living person has no
 * detail in the app's data whatever the cards would show.
 */

const TODAY = new Date('2026-12-10T10:00:00');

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

/** The app's own card settings and how its tree draws them. */
async function appCards(page: Page): Promise<unknown> {
    return page.evaluate(() => ({
        stored: localStorage.getItem('strom-settings'),
        density: window.Strom.SettingsManager.getCardDensity(),
        fields: window.Strom.SettingsManager.getCardFields(),
        photo: window.Strom.SettingsManager.getCardPhoto(),
        spacing: window.Strom.SettingsManager.getTreeSpacing(),
        body: { density: document.body.dataset.cardDensity, place: document.body.dataset.cardPhotoPlace ?? null, shape: document.body.dataset.cardPhotoShape },
    }));
}

test('Custom…: the package\'s own card settings, the app of the package opens with them, the app\'s own unchanged', async ({ page, browser }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(TODAY);
    await openApp(page);
    await page.evaluate(async () => {
        await window.Strom.UI.loadDemoTree();
        await window.Strom.TreeRenderer.setFocus('demo_daniel' as never);
    });
    await expect(card(page, 'Daniel')).toBeVisible();
    const before = await appCards(page);

    await cardAction(page, 'Daniel', 'gift-tree');
    const dialog = page.locator('#gift-modal');
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    const select = dialog.locator('[data-gk="cards"]');
    await expect(select.locator('option')).toHaveText(['Compact', 'Normal', 'Detailed', 'Register', 'As in the tree', 'Custom…']);
    await select.selectOption('custom');

    // Step 4's own screen: the panel of Settings › Person card, started from the app's own settings.
    const look = dialog.locator('.gift-cardlook');
    await expect(look).toBeVisible();
    await expect(dialog.locator('#gift-sub')).toHaveText('step 4 of 6: What the package holds › Cards in the app');
    await expect(look.locator('.gift-cardlook-note')).toContainText('the app’s own card settings stay as they are');
    const tiles = look.locator('.card-type-row .card-type-tile');
    await expect(tiles).toHaveCount(5);
    await expect(look.locator('#gift-card-type-row')).toHaveCount(1);
    await expect(look.locator('[aria-checked="true"]')).toHaveAttribute('data-density', (before as { density: string }).density);
    // The keyboard is on the chosen type.
    await expect(look.locator('.card-type-row [aria-checked="true"]')).toBeFocused();

    // Custom with its details: baptism on, full dates, labels, the years; the photo large, rounded, above the name.
    await look.locator('.card-type-tile[data-density="custom"]').click();
    await expect(look.locator('.card-fields-settings')).toBeVisible();
    await look.locator('.card-fields-list input[data-key="baptism"]').check();
    await look.locator('.card-fields-date [data-full="1"]').click();
    await look.locator('.card-look-style [data-value="labels"]').click();
    await look.locator('.card-look-years').check();
    await look.locator('.card-look-photo-size [data-value="large"]').click();
    await look.locator('.card-look-photo-shape [data-value="rounded"]').click();
    await look.locator('.card-look-photo-place [data-value="above"]').click();
    await expect(look.locator('.card-look-photo-place [data-value="above"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(look.locator('.card-preview-settings .person-card[data-place="above"][data-shape="rounded"]')).toHaveCount(1);
    // The diagram's spacing (1221): from the app's own (Normal), set to Dense for the package.
    const spacing = look.locator('.gift-cardlook-spacing');
    await expect(spacing.locator('input[value="normal"]')).toBeChecked();
    await spacing.locator('label', { hasText: 'Dense' }).click();
    await expect(spacing.locator('input[value="dense"]')).toBeChecked();
    // The scope sentences are the package's: nothing about this device.
    await expect(look).not.toContainText('on this device');
    // Nothing overflows sideways.
    const wide = await dialog.locator('.modal').evaluate(m => [m, ...m.querySelectorAll('.gift-pane, .gift-cardlook, .gift-cardlook .settings-row')]
        .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className));
    expect(wide).toEqual([]);
    // The app's own card settings and its tree: unchanged.
    expect(await appCards(page)).toEqual(before);

    // Done: back on step 4 with "Custom…" and "Card settings…", which opens them again as they were.
    await look.locator('[data-gk="cards-done"]').click();
    await expect(look).toHaveCount(0);
    await expect(select).toHaveValue('custom');
    await expect(dialog.locator('[data-gk="cards-edit"]')).toBeFocused();
    await dialog.locator('[data-gk="cards-edit"]').click();
    await expect(dialog.locator('.gift-cardlook .card-look-style [data-value="labels"]')).toHaveAttribute('aria-pressed', 'true');
    // ‹ in the header goes back to step 4 too.
    await dialog.locator('#gift-back').click();
    await expect(dialog.locator('.gift-cardlook')).toHaveCount(0);
    await expect(dialog.locator('#gift-sub')).toHaveText('step 4 of 6: What the package holds');
    // The footer's Back closes the screen as well, as on the Branches screen of step 2 (1221): still step 4.
    await dialog.locator('[data-gk="cards-edit"]').click();
    await expect(dialog.locator('.gift-cardlook .gift-cardlook-spacing input[value="dense"]')).toBeChecked();
    await dialog.locator('#gift-prev').click();
    await expect(dialog.locator('.gift-cardlook')).toHaveCount(0);
    await expect(dialog.locator('#gift-sub')).toHaveText('step 4 of 6: What the package holds');
    await expect(select).toHaveValue('custom');

    // Create the package; its app carries the own settings.
    await dialog.locator('#gift-nav [data-step="6"]').click();
    await expect(dialog.locator('#gift-next')).toHaveText('Create package');
    const downloaded = page.waitForEvent('download', { timeout: 60_000 });
    await dialog.locator('#gift-next').click();
    const download = await downloaded;
    await expect(dialog.locator('.gift-run[data-phase="done"]')).toBeVisible({ timeout: 60_000 });
    const zip = readZip(readFileSync((await download.path())!));
    const app = [...zip].find(([p]) => p.endsWith('/Family tree (app).html'))![1].toString('utf8');
    const m = /window\.STROM_EMBEDDED_DATA = (\{[\s\S]*?\});<\/script>/.exec(app);
    const envelope = JSON.parse(m![1]) as {
        view?: { cardDensity: string; cardFields?: Record<string, unknown>; treeSpacing?: string }; cardPhoto?: unknown;
        data: { persons: Record<string, Record<string, unknown>> };
    };
    expect(envelope.view?.cardDensity).toBe('custom');
    expect(envelope.view?.cardFields).toMatchObject({ fullDate: true, style: 'labels', years: true });
    expect(envelope.view?.cardFields?.on).toContain('baptism');
    expect(envelope.cardPhoto).toEqual({ size: 'large', shape: 'rounded', show: true, place: 'above' });
    expect(envelope.view?.treeSpacing).toBe('dense');
    // Protected living (Eva, under initials): no place or full date though the cards would show them.
    const eva = envelope.data.persons.demo_eva;
    expect(eva.birthPlace).toBeUndefined();
    expect(String(eva.birthDate ?? '')).not.toContain('-');
    // The app's own card settings: still unchanged after the making.
    expect(await appCards(page)).toEqual(before);

    // The next package of this tree for a new recipient starts on "Custom…" with those settings (1221).
    await dialog.locator('.modal-header .close-btn').click();
    await expect(dialog).not.toHaveClass(/active/);
    await page.evaluate(() => window.Strom.UI.showGiftTree({ personId: 'demo_emma' as never }));
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    await expect(select).toHaveValue('custom');
    await dialog.locator('[data-gk="cards-edit"]').click();
    await expect(dialog.locator('.gift-cardlook .gift-cardlook-spacing input[value="dense"]')).toBeChecked();
    await page.keyboard.press('Escape');
    await dialog.locator('.modal-header .close-btn').click();
    await expect(dialog).not.toHaveClass(/active/);

    // The package's app opened in a fresh browser: its cards as set.
    const path = testInfo.outputPath('gift-custom-cards.html');
    writeFileSync(path, app);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const gift = await ctx.newPage();
    await seedResearchPromoSeen(gift);
    await seedWhatsNewSeen(gift);
    await seedBrowseStartSeen(gift);
    await seedSetting(gift, 'onThisDay', false);
    await gift.goto(pathToFileURL(path).href);
    await expect(gift.locator('#tree-canvas .person-card').first()).toBeVisible();
    const welcome = gift.locator('#share-welcome-modal');
    if (await welcome.evaluate(w => w.classList.contains('active'))) await welcome.locator('.share-welcome-buttons > button').nth(1).click();
    expect(await gift.evaluate(() => ({
        density: window.Strom.SettingsManager.getCardDensity(),
        photo: window.Strom.SettingsManager.getCardPhoto(),
        fields: window.Strom.SettingsManager.getCardFields(),
        spacing: window.Strom.SettingsManager.getTreeSpacing(),
    }))).toMatchObject({
        density: 'custom',
        spacing: 'dense',
        photo: { size: 'large', shape: 'rounded', show: true, place: 'above' },
        fields: { fullDate: true, style: 'labels', years: true },
    });
    await expect(gift.locator('body')).toHaveAttribute('data-card-density', 'custom');
    await expect(gift.locator('body')).toHaveAttribute('data-card-photo-place', 'above');
    await expect(gift.locator('body')).toHaveAttribute('data-card-photo-shape', 'rounded');
    // Daniel's card: the details' lines with their labels and the full date of birth.
    const daniel = card(gift, 'Daniel');
    await expect(daniel.locator('.card-body--custom .card-lines')).toBeVisible();
    await expect(daniel).toContainText('1972');
    await expect(daniel.locator('.card-head--years')).toHaveCount(1);
    await ctx.close();

    // Another tree: its first package starts on Detailed (1221).
    await page.evaluate(async () => {
        const S = window.Strom;
        const id = S.TreeManager.createTree('Second');
        await S.UI.switchToTree(id);
        const p = S.DataManager.createPerson({ firstName: 'Ida', lastName: 'Second', gender: 'female' });
        const mother = S.DataManager.createPerson({ firstName: 'Alma', lastName: 'Second', gender: 'female' });
        S.DataManager.addParentChild(mother.id, p.id);
        await S.TreeRenderer.setFocus(p.id);
        S.UI.showGiftTree({ personId: p.id });
    });
    await expect(dialog).toHaveClass(/active/);
    await dialog.locator('#gift-nav [data-step="4"]').click();
    await expect(dialog.locator('[data-gk="cards"]')).toHaveValue('detailed');
});

test('Custom…\'s screen in German on a computer, a tablet, a phone upright and sideways, light and dark, a long name: nothing overflows or overlaps', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(TODAY);
    await openApp(page);
    await page.evaluate(async () => {
        await window.Strom.UI.loadDemoTree();
        window.Strom.DataManager.updatePerson('demo_daniel' as never, { lastName: 'Berg-Hohenstaufen-Wittelsbach' });
        await window.Strom.TreeRenderer.setFocus('demo_daniel' as never);
        window.Strom.UI.setLanguage('de' as never);
    });
    for (const [w, h] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
        for (const theme of ['light', 'dark'] as const) {
            const where = `${w}×${h} ${theme}`;
            await page.setViewportSize({ width: w, height: h });
            await page.evaluate(t => window.Strom.SettingsManager.setTheme(t), theme);
            await page.evaluate(() => window.Strom.UI.showGiftTree({ personId: 'demo_daniel' as never }));
            const dialog = page.locator('#gift-modal');
            await expect(dialog, where).toHaveClass(/active/);
            const nav = dialog.locator('#gift-nav');
            if (await nav.isVisible()) await nav.locator('[data-step="4"]').click();
            else {
                await dialog.locator('#gift-sub-btn').click();
                await page.locator('.gift-steps-sheet #gift-sheet-step-4').click();
            }
            await dialog.locator('[data-gk="cards"]').selectOption('custom');
            const look = dialog.locator('.gift-cardlook');
            await expect(look, where).toBeVisible();
            await look.locator('.card-type-tile[data-density="custom"]').click();
            await expect(look.locator('.card-fields-settings'), where).toBeVisible();
            await expect(dialog.locator('#gift-sub'), where).toContainText('Karten in der App');
            const wide = await dialog.locator('.modal').evaluate(m => [m, ...m.querySelectorAll('.gift-pane, .gift-cardlook, .gift-cardlook *')]
                .filter(e => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).overflowX !== 'auto' && getComputedStyle(e).overflowX !== 'scroll')
                .map(e => `${e.tagName}.${e.className}`));
            expect(wide, where).toEqual([]);
            // The type tiles and the photo's buttons never overlap one another.
            const overlaps = await look.evaluate(el => {
                const boxes = [...el.querySelectorAll<HTMLElement>('.card-type-tile, .card-look-photo-size button, .card-look-photo-shape button, .card-look-photo-place button, .gift-cardlook-spacing label, .gift-cardlook-done')]
                    .filter(b => b.offsetParent).map(b => ({ n: b.textContent?.trim() ?? '', r: b.getBoundingClientRect() }));
                const out: string[] = [];
                for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
                    const a = boxes[i].r, b = boxes[j].r;
                    if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1) out.push(`${boxes[i].n} × ${boxes[j].n}`);
                }
                return out;
            });
            expect(overlaps, where).toEqual([]);
            // Done is reachable at the screen's end.
            await look.locator('[data-gk="cards-done"]').scrollIntoViewIfNeeded();
            await expect(look.locator('[data-gk="cards-done"]'), where).toBeInViewport();
            await look.locator('.gift-cardlook-body').scrollIntoViewIfNeeded();
            await dialog.locator('.gift-pane').evaluate(p => { p.scrollTop = 0; });
            await page.screenshot({ path: testInfo.outputPath(`E-${w}x${h}-${theme}.png`) });
            // The spacing (1221): whole on screen, its two choices side by side.
            await look.locator('.gift-cardlook-spacing').scrollIntoViewIfNeeded();
            await expect(look.locator('.gift-cardlook-spacing label'), where).toHaveText(['Normal', 'Dicht']);
            await page.screenshot({ path: testInfo.outputPath(`E-${w}x${h}-${theme}-spacing.png`) });
            await page.keyboard.press('Escape');
            await expect(look, where).toHaveCount(0);
            await dialog.locator('.modal-header .close-btn').click();
            await expect(dialog, where).not.toHaveClass(/active/);
        }
    }
});
