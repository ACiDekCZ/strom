import { test, expect, type Page } from '@playwright/test';
import { pathToFileURL } from 'node:url';
import { openApp, reloadApp, createFirstPerson, card } from './helpers.js';

/**
 * What the app has beside its script (scripts/bundle.js): the languages other
 * than English and the help. A start must not read them (they were a third of
 * its time), and they must be there when asked for: with no network, and from
 * a saved copy of the app opened as a file.
 */

/** Counts the language packs the page reads (each runs as a script put into the page and taken out;
 * the app's own script comes from the parser, on a slow computer in parts, so its size does not tell it). */
async function countPacks(page: Page): Promise<() => Promise<number>> {
    await page.addInitScript(() => {
        const w = window as unknown as { __packsRead: number };
        w.__packsRead = 0;
        new MutationObserver(records => {
            for (const r of records) {
                for (const n of r.addedNodes) {
                    if (n instanceof HTMLScriptElement && !n.type && !n.id && n.parentNode === null
                        && n.text.includes('__stromLangPack')) w.__packsRead++;
                }
            }
        }).observe(document, { childList: true, subtree: true });
    });
    return () => page.evaluate(() => (window as unknown as { __packsRead: number }).__packsRead);
}

const setLanguage = async (page: Page, code: string): Promise<void> => {
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    await page.locator(`#settings-modal input[name="language"][value="${code}"]`).check();
    await expect(page.locator('html')).toHaveAttribute('lang', code);
    await page.keyboard.press('Escape');
};

const helpOpens = async (page: Page, title: string): Promise<void> => {
    await page.evaluate(() => window.Strom.UI.showHelp());
    await expect(page.locator('.help-modal')).toContainText(title);
    await page.keyboard.press('Escape');
    await expect(page.locator('.help-modal')).toHaveCount(0);
};

test('an English start reads no other language, with a tree either', async ({ page }) => {
    const packs = await countPacks(page);
    await openApp(page);
    expect(await packs()).toBe(0);
    await createFirstPerson(page, 'Jan', 'Novak');
    await reloadApp(page);
    await expect(card(page, 'Jan')).toBeVisible();
    expect(await packs()).toBe(0);
    // The counter itself works: a language asked for is one pack, read once.
    await setLanguage(page, 'de');
    await setLanguage(page, 'en');
    await setLanguage(page, 'de');
    expect(await packs()).toBe(1);
});

test.describe('a browser in Czech', () => {
    test.use({ locale: 'cs-CZ' });
    test('reads the Czech pack alone', async ({ page }) => {
        const packs = await countPacks(page);
        await openApp(page);
        await expect(page.locator('html')).toHaveAttribute('lang', 'cs');
        expect(await packs()).toBe(1);
    });
});

test('a saved copy of the app opened as a file with no network has every language and the help, and saves a whole copy again', async ({ page, context }, testInfo) => {
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak');
    const save = async (name: string): Promise<string> => {
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.evaluate(() => window.Strom.AppExporter.exportApp()),
        ]);
        const out = testInfo.outputPath(name);
        await download.saveAs(out);
        return out;
    };
    const first = await save('copy.html');
    await context.setOffline(true);
    await page.goto(pathToFileURL(first).href);
    await expect(card(page, 'Jan')).toBeVisible();
    // Its welcome, once for this tree (the copy's copy has none).
    await page.locator('#share-welcome-close').click();
    for (const code of ['cs', 'de', 'pl', 'en']) await setLanguage(page, code);
    await helpOpens(page, 'How Strom works');

    // The copy of a copy (a relative keeps the tree and sends the file on).
    await page.evaluate(() => window.Strom.UI.stayWithFile());
    await expect(page.locator('body')).not.toHaveClass(/browse-mode/);
    const second = await save('copy-of-copy.html');
    await page.goto(pathToFileURL(second).href);
    await page.getByRole('button', { name: 'View the tree from the file' }).click();
    await expect(card(page, 'Jan')).toBeVisible();
    await setLanguage(page, 'pl');
    const parts = await page.evaluate(() => ['strom-lang-cs', 'strom-lang-de', 'strom-lang-pl', 'strom-help-data']
        .map(id => document.querySelectorAll(`#${id}`).length));
    expect(parts).toEqual([1, 1, 1, 1]);
});
