import { test, expect, Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { openApp } from './helpers.js';

/**
 * "How Strom works" (1105): the help embedded in the app file opens from the
 * Actions menu, from About and from More on a phone; contents A · R · S, a
 * chapter with a jump to a rule, the search, the glossary, Back (also the
 * system one), Escape and no network at all.
 */

const help = (page: Page) => page.locator('.help-modal');
const main = (page: Page) => page.locator('.help-main');

/**
 * A part's chapters in the help pinned for this app (vendor/strom-doc, `npm run help:pin`), in the
 * order of its English contents (README: "## A …" and "- [A1 Title](A1-….md): …"): what the app's
 * contents must list, whatever chapters a new pin adds.
 */
function pinnedChapters(part: 'A' | 'R' | 'S'): { id: string; title: string }[] {
    const out: { id: string; title: string }[] = [];
    let inPart = false;
    for (const line of readFileSync('vendor/strom-doc/en/README.md', 'utf-8').split('\n')) {
        const h = line.match(/^##\s+([ARS])\s/);
        if (h) { inPart = h[1] === part; continue; }
        if (/^#{1,2}\s/.test(line)) { inPart = false; continue; }
        const item = line.match(/^[-*]\s+\[([ARS]\d+)\s+([^\]]+)\]\(/);
        if (inPart && item && item[1][0] === part) out.push({ id: item[1], title: item[2] });
    }
    return out;
}

async function openFromMenu(page: Page): Promise<void> {
    await page.locator('.actions-menu-btn').click();
    await page.locator('#actions-help-row').click();
    await expect(help(page)).toBeVisible();
}

async function search(page: Page, q: string): Promise<void> {
    await page.locator('.help-search-input').fill(q);
}

test.describe('How Strom works on a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the Actions menu opens it right above Settings: contents A · R · S, the field ready, Esc closes @smoke', async ({ page }) => {
        await openApp(page);
        await page.locator('.actions-menu-btn').click();
        const row = page.locator('#actions-help-row');
        await expect(row).toHaveText('How Strom works');
        const order = await page.locator('#actions-menu-dropdown').evaluate(menu =>
            [...menu.children].map(el => el.id).filter(id => ['actions-settings-divider', 'actions-help-row', 'actions-settings-row'].includes(id)));
        expect(order).toEqual(['actions-settings-divider', 'actions-help-row', 'actions-settings-row']);
        await row.click();
        await expect(help(page)).toBeVisible();
        await expect(help(page)).toHaveAttribute('aria-label', 'How Strom works');
        await expect(page.locator('#actions-menu-dropdown')).not.toHaveClass(/active/);
        await expect(page.locator('.help-part-id')).toHaveText(['A', 'R', 'S']);
        await expect(page.locator('.help-ch[data-chapter="R2"]')).toBeVisible();
        await expect(page.locator('.help-docver')).toContainText(/Describes the Strom app \d+\.\d+\.\d+ and research \d+\.\d+\.\d+\./);
        await expect(page.locator('.help-search-input')).toBeFocused();
        // Licence and source at the end of the contents.
        await expect(page.locator('.help-home-end a[href="https://creativecommons.org/licenses/by/4.0/"]')).toHaveText('CC BY 4.0 ↗');
        await expect(page.locator('.help-home-end a[href="https://github.com/ACiDekCZ/strom-doc"]')).toHaveAttribute('target', '_blank');
        await page.keyboard.press('Escape');
        await expect(page.locator('.help-overlay')).toHaveCount(0);
    });

    test('About offers it under its description: one click closes About and opens the help', async ({ page }) => {
        await openApp(page);
        await page.locator('.app-logo').click();
        const about = page.locator('#about-modal');
        const button = about.locator('.about-help');
        await expect(button).toContainText('How Strom works');
        await expect(button).toContainText('What the app and research base their decisions on');
        await button.click();
        await expect(about).not.toHaveClass(/active/);
        await expect(help(page)).toBeVisible();
    });

    test('a chapter: its rules on the left, a link inside goes there, Back returns to the same place', async ({ page }) => {
        await openApp(page);
        await openFromMenu(page);
        await page.locator('.help-ch[data-chapter="R2"]').click();
        await expect(page.locator('.help-h1')).toContainText('R2');
        await expect(page.locator('.help-side')).toBeVisible();
        await expect(page.locator('.help-side-ch[aria-current="page"]')).toContainText('R2');
        await expect(page.locator('.help-toc')).toBeHidden();
        await expect(page.locator('.help-web')).toHaveAttribute('href', /^https:\/\/stromapp\.info\/doc\/R2\//);
        // Down to a link to another number, remember where the reader was.
        const link = page.locator('.help-article a.help-ref').filter({ hasNot: page.locator('[href="#index"]') }).last();
        await link.scrollIntoViewIfNeeded();
        const before = await main(page).evaluate(el => el.scrollTop);
        expect(before).toBeGreaterThan(0);
        const target = (await link.getAttribute('href'))!.slice(1);
        await link.click();
        await expect(page.locator('.help-back')).toBeVisible();
        if (target.includes('.')) await expect(page.locator(`.help-rule[data-rule="${target}"]`)).toHaveClass(/is-target/);
        await page.locator('.help-back').click();
        await expect(page.locator('.help-h1')).toContainText('R2');
        await expect.poll(() => main(page).evaluate(el => el.scrollTop)).toBe(before);
        // Copy link: the short address, then "Copied" for a moment.
        const copy = page.locator('.help-rule[data-rule="R2.1"] .help-copy');
        await expect(copy).toHaveAttribute('title', 'https://stromapp.info/doc/R2.1');
        await copy.click();
        await expect(copy).toContainText('Copied');
    });

    test('Using the app (A9) is in the contents of the app part; A9.4 by its number, nothing in it recommends computer use', async ({ page }) => {
        await openApp(page);
        await openFromMenu(page);
        const chapter = page.locator('.help-ch[data-chapter="A9"]');
        await expect(chapter.locator('.help-ch-title')).toHaveText('Using the app');
        // Part A (the app) lists the pinned help's chapters of the app in their order, A9 among them
        // (read from the pin: a new chapter after it, like A10, changes nothing here).
        const pinned = pinnedChapters('A');
        expect(pinned.map(c => c.id)).toContain('A9');
        expect(pinned.find(c => c.id === 'A9')?.title).toBe('Using the app');
        const partA = page.locator('.help-part').first();
        await expect(partA.locator('.help-ch')).toHaveCount(pinned.length);
        expect(await partA.locator('.help-ch').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.chapter))).toEqual(pinned.map(c => c.id));
        await chapter.click();
        await expect(page.locator('.help-h1')).toContainText('A9');
        for (const id of ['A9.1', 'A9.2', 'A9.3', 'A9.4']) await expect(page.locator(`.help-rule[data-rule="${id}"]`)).toHaveCount(1);
        await search(page, 'a9.4');
        await expect(page.locator('.help-num-hit')).toContainText('A9.4');
        await page.locator('.help-search-input').press('Enter');
        const rule = page.locator('.help-rule[data-rule="A9.4"]');
        await expect(rule).toHaveClass(/is-target/);
        await expect(rule.locator('.help-rule-title')).toContainText('The agent in the app');
        await expect(page.locator('.help-article')).toContainText('strom nowhere recommends turning computer use on');
    });

    test('search: a number and Enter jump to the rule; a word lists terms and rules with the match marked; nothing found says so', async ({ page }) => {
        await openApp(page);
        await openFromMenu(page);
        await search(page, 'r2.4');
        await expect(page.locator('.help-num-hit')).toContainText('R2.4');
        await page.locator('.help-search-input').press('Enter');
        await expect(page.locator('.help-h1')).toContainText('R2');
        const rule = page.locator('.help-rule[data-rule="R2.4"]');
        await expect(rule).toHaveClass(/is-target/);
        await expect(rule.locator('.help-rule-title')).toBeFocused();
        await expect(rule).toBeInViewport();
        // The highlight goes after a moment.
        await expect(rule).not.toHaveClass(/is-target/, { timeout: 5000 });

        await search(page, 'conflict');
        await expect(page.locator('.help-results')).toBeVisible();
        await expect(page.locator('.help-group-title').last()).toContainText(/Rules · \d+/);
        await expect(page.locator('.help-results mark').first()).toBeVisible();
        expect((await page.locator('.help-results mark').first().textContent())!.toLowerCase()).toContain('conflict');

        await search(page, 'qqxyzzy');
        await expect(page.locator('.help-none-title')).toHaveText('Nothing found for “qqxyzzy”.');
        await page.locator('.help-none .help-index-link').click();
        await expect(page.locator('.help-index .help-h1')).toHaveText('Glossary');
        await expect(page.locator('.help-letter').first()).toBeVisible();
        await expect(page.locator('.help-term').first().locator('.help-chip').first()).toBeVisible();
        // Only letters in the letter bar; "↻ repeats" stands under R (1105).
        for (const t of await page.locator('.help-letters .help-letter').allTextContents()) expect(t).toMatch(/^\p{Lu}$/u);
        const underLetter = await page.locator('.help-term').evaluateAll(rows => {
            let letter = '';
            for (const r of rows as HTMLElement[]) {
                letter = r.dataset.letter ?? letter;
                if (r.querySelector('.help-term-label')?.textContent?.startsWith('↻')) return letter;
            }
            return null;
        });
        expect(underLetter).toBe('R');
    });

    test('an unknown number shows the contents with a note; Escape clears the field first, then closes the help alone', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(page.locator('#settings-modal')).toHaveClass(/active/);
        await page.evaluate(() => window.Strom.UI.showHelp('R9.14'));
        await expect(help(page)).toBeVisible();
        await expect(page.locator('.help-notice')).toHaveText('Rule R9.14 is not in the help. Here are the contents.');
        await expect(page.locator('.help-notice')).toHaveAttribute('role', 'status');
        // Above the Settings dialog.
        const z = await page.locator('.help-overlay').evaluate(el => Number(getComputedStyle(el).zIndex));
        expect(z).toBeGreaterThan(1500);
        await search(page, 'pla');
        await page.locator('.help-search-input').press('Escape');
        await expect(page.locator('.help-search-input')).toHaveValue('');
        await expect(help(page)).toBeVisible();
        await page.locator('.help-search-input').press('Escape');
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        await expect(page.locator('#settings-modal')).toHaveClass(/active/);
    });

    test('closing returns the keyboard to what opened it', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => {
            const b = document.createElement('button');
            b.id = 'help-opener-probe';
            b.textContent = '?';
            document.body.appendChild(b);
            b.focus();
            window.Strom.UI.showHelp('R2.4', b);
        });
        await expect(page.locator('.help-rule[data-rule="R2.4"]')).toHaveClass(/is-target/);
        await page.locator('.help-close').click();
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        await expect(page.locator('#help-opener-probe')).toBeFocused();
    });

    test('works offline: opening it asks the network for nothing', async ({ page, context }) => {
        await openApp(page);
        const requests: string[] = [];
        page.on('request', r => requests.push(r.url()));
        await context.setOffline(true);
        await openFromMenu(page);
        await page.locator('.help-ch[data-chapter="A1"]').click();
        await expect(page.locator('.help-h1')).toContainText('A1');
        await page.locator('.help-side-home').click();
        await expect(page.locator('.help-home')).toBeVisible();
        expect(requests).toEqual([]);
        await context.setOffline(false);
    });

    test('the system Back goes back inside the help, then closes it', async ({ page }) => {
        await openApp(page);
        await openFromMenu(page);
        await page.locator('.help-ch[data-chapter="R4"]').click();
        await expect(page.locator('.help-h1')).toContainText('R4');
        await page.goBack();
        await expect(page.locator('.help-home')).toBeVisible();
        await expect(help(page)).toBeVisible();
        await page.goBack();
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        await expect(page.locator('.toolbar')).toBeVisible();
    });
});

test.describe('How Strom works on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('More offers it between Settings and About; it fills the screen, the search field leads the contents @smoke', async ({ page }) => {
        await openApp(page);
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(page.locator('.person-card').first()).toBeVisible();
        await page.locator('#bb-view-more').tap();
        const tiles = page.locator('.bottom-sheet-pair:has(#sheet-help) .bottom-sheet-item');
        await expect(tiles).toHaveText(['Settings', 'How Strom works', 'About Strom']);
        await page.locator('#sheet-help').tap();
        await expect(help(page)).toBeVisible();
        await expect(page.locator('.bottom-sheet-menu')).toHaveCount(0);
        const box = (await help(page).boundingBox())!;
        expect(box.width).toBe(390);
        expect(box.height).toBe(844);
        await expect(page.locator('.help-home-search')).toBeVisible();
        await expect(page.locator('.help-search')).toBeHidden();
        await page.locator('.help-ch[data-chapter="R2"]').tap();
        await expect(page.locator('.help-back')).toBeVisible();
        await expect(page.locator('.help-side')).toBeHidden();
        await page.locator('.help-toc-toggle').tap();
        await page.locator('.help-toc-row', { hasText: 'R2.4' }).first().tap();
        await expect(page.locator('.help-rule[data-rule="R2.4"]')).toHaveClass(/is-target/);
        await page.locator('.help-close').tap();
        await expect(page.locator('.help-overlay')).toHaveCount(0);
    });
});

test.describe('How Strom works in German: nothing overflows', () => {
    test.use({ locale: 'de-DE' });

    for (const width of [390, 1440]) {
        test(`${width} wide: contents, a long chapter, the search and the glossary stay within the window`, async ({ page }) => {
            await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
            await openApp(page);
            await page.evaluate(() => window.Strom.UI.showHelp());
            await expect(help(page)).toHaveAttribute('aria-label', 'So funktioniert Strom');
            const fits = () => page.evaluate(() => {
                const out: string[] = [];
                for (const el of document.querySelectorAll<HTMLElement>('.help-modal, .help-main, .help-col, .help-header')) {
                    if (el.scrollWidth > el.clientWidth + 1) out.push(`${el.className} ${el.scrollWidth}>${el.clientWidth}`);
                }
                return out;
            });
            expect(await fits()).toEqual([]);
            for (const target of ['S1', 'R9', 'A5', 'index']) {
                await page.evaluate(t => window.Strom.UI.showHelp(t), target);
                await expect(target === 'index' ? page.locator('.help-index') : page.locator('.help-h1')).toBeVisible();
                expect(await fits()).toEqual([]);
            }
            await page.evaluate(() => window.Strom.UI.showHelp());
            if (width < 600) await page.locator('.help-home-search').click();
            await search(page, 'Widerspruch');
            await expect(page.locator('.help-rule-hit').first()).toBeVisible();
            expect(await fits()).toEqual([]);
        });
    }
});

test.describe('How Strom works: code in a table never breaks inside (1105)', () => {
    for (const locale of ['cs-CZ', 'de-DE']) {
        test.describe(locale, () => {
            test.use({ locale });

            for (const width of [1440, 390]) {
                test(`${width} wide: each field name and command in a cell keeps one line, a narrow table scrolls in its own frame`, async ({ page }) => {
                    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
                    await openApp(page);
                    await page.evaluate(() => window.Strom.UI.showHelp());
                    await expect(help(page)).toBeVisible();
                    if (width < 600) await page.locator('.help-home-search').click();
                    await search(page, 'R8.3.3');
                    await page.locator('.help-search-input').press('Enter');
                    const rule = page.locator('.help-rule[data-rule="R8.3.3"]');
                    await expect(rule).toHaveClass(/is-target/);

                    // Code boxes in cells drawn on more than one line, and what sticks out
                    // of the help outside a table's own scrolling frame.
                    const check = () => page.evaluate(() => {
                        const broken = [...document.querySelectorAll<HTMLElement>('.help-table td .help-icode')]
                            .filter(c => c.getClientRects().length !== 1)
                            .map(c => c.textContent);
                        const overflow: string[] = [];
                        for (const el of document.querySelectorAll<HTMLElement>('html, body, .help-modal, .help-main, .help-col, .help-header')) {
                            if (el.scrollWidth > el.clientWidth + 1) overflow.push(`${el.className || el.tagName} ${el.scrollWidth}>${el.clientWidth}`);
                        }
                        const col = document.querySelector('.help-col')!.getBoundingClientRect();
                        const wraps = [...document.querySelectorAll<HTMLElement>('.help-table-wrap')];
                        for (const w of wraps) {
                            if (w.getBoundingClientRect().right > col.right + 1) overflow.push('help-table-wrap sticks out');
                        }
                        return { broken, overflow, tables: wraps.length, scrolling: wraps.filter(w => w.scrollWidth > w.clientWidth + 1).length };
                    });

                    // R8.3.3: the field names (entries, illegible, certainty, section).
                    const codes = await rule.evaluate(r => {
                        let el: Element | null = r;
                        while ((el = el.nextElementSibling) && !el.matches('.help-table-wrap')) { /* to the rule's table */ }
                        return el ? [...el.querySelectorAll('td .help-icode')].map(c => c.textContent) : [];
                    });
                    expect(codes).toEqual(expect.arrayContaining(['entries', 'illegible', 'certainty', 'section']));
                    let r = await check();
                    expect(r.broken).toEqual([]);
                    expect(r.overflow).toEqual([]);
                    if (width < 600) expect(r.scrolling).toBeGreaterThan(0);

                    // Commands with spaces and links with parameters (--way browser,
                    // ?tree=…&research=…&person=…) stay whole too.
                    for (const chapter of ['R9', 'S1']) {
                        await page.evaluate(c => window.Strom.UI.showHelp(c), chapter);
                        await expect(page.locator('.help-h1')).toContainText(chapter);
                        r = await check();
                        expect(r.tables).toBeGreaterThan(0);
                        expect(r.broken).toEqual([]);
                        expect(r.overflow).toEqual([]);
                    }
                });
            }
        });
    }
});

// The beginners' guide on the website (spec 101 U6): the end of the help's contents and the empty tree link it in
// the app's language, in a new window, with ↗; a change of language moves the address along.
test.describe('Genealogy basics on the web (101 U6)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the help contents and the empty tree link the guide in the app language', async ({ page }) => {
        await openApp(page);
        const empty = page.locator('#empty-state-learn');
        await expect(empty).toBeVisible();
        await expect(empty).toHaveAttribute('href', 'https://stromapp.info/learn/');
        await expect(empty).toHaveAttribute('target', '_blank');
        await expect(empty).toHaveText('Genealogy basics: where research starts ↗');
        await page.evaluate(() => window.Strom.UI.showHelp());
        const link = page.locator('.help-home-end a.help-learn');
        await expect(link).toHaveAttribute('href', 'https://stromapp.info/learn/');
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveText('Genealogy basics – a guide to research on the web ↗');
        await page.keyboard.press('Escape');
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        for (const [lang, text] of [['cs', 'Základy bádání: jak začít s rodopisem ↗'], ['de', 'Grundlagen der Ahnenforschung: der Einstieg ↗'], ['pl', 'Podstawy genealogii: od czego zacząć ↗']] as const) {
            await page.evaluate(l => window.Strom.UI.setLanguage(l as never), lang);
            await expect(empty).toHaveAttribute('href', `https://stromapp.info/${lang}/learn/`);
            await expect(empty).toHaveText(text);
        }
        await page.evaluate(() => window.Strom.UI.showHelp());
        await expect(page.locator('.help-home-end a.help-learn')).toHaveAttribute('href', 'https://stromapp.info/pl/learn/');
    });

    test('on a phone the empty tree keeps the link clear of the zoom buttons, the arrow with the words', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        const link = page.locator('#empty-state-learn');
        await expect(link).toBeVisible();
        const hits = await link.evaluate(a => {
            const r = a.getBoundingClientRect();
            return [...document.querySelectorAll<HTMLElement>('.zoom-controls button')].filter(b => b.getClientRects().length > 0)
                .filter(b => { const q = b.getBoundingClientRect(); return r.left < q.right && q.left < r.right && r.top < q.bottom && q.top < r.bottom; }).length;
        });
        expect(hits).toBe(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    });
});
