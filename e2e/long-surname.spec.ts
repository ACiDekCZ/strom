import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * A surname wider than its place breaks within the word with four letters at
 * least on the next row ("…berge|rová"), never with one alone: a person's
 * page and its family (the card: card-name-rows.test.ts, 1227). Invented names.
 */

const SURNAME = 'Hlaváčková-Schwarzenbergerová';

async function tree(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        p1: { firstName: 'Maximiliana Theresia', lastName: SURNAME, gender: 'female', birthDate: '1875', deathDate: '1941', partners: ['p2'] },
        p2: { firstName: 'Florimund', lastName: 'Schwarzenbergenthal', birthDate: '1870', deathDate: '1939' },
        p3: { firstName: 'Kordula', lastName: 'Pfefferkornschwarzová', gender: 'female', birthDate: '1899', deathDate: '1970', parents: ['p1', 'p2'] },
    }, 'Pfefferkorn', 'p1');
}

/** The ends of words left alone on a row: fewer than four letters of a word that began on the row above. */
const orphans = (page: Page, selector: string) => page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        if (!el.getBoundingClientRect().width) continue;
        const letters: { ch: string; top: number }[] = [];
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            for (let i = 0; i < n.textContent!.length; i++) {
                const r = document.createRange();
                r.setStart(n, i); r.setEnd(n, i + 1);
                letters.push({ ch: n.textContent![i], top: Math.round(r.getBoundingClientRect().top) });
            }
        }
        let word: { ch: string; top: number }[] = [];
        for (const l of [...letters, { ch: ' ', top: 0 }]) {
            if (/\p{L}/u.test(l.ch)) { word.push(l); continue; }
            const last = word[word.length - 1];
            const end = word.filter(w => Math.abs(w.top - last.top) < 3);
            if (word.length > end.length && end.length < 4) out.push(end.map(w => w.ch).join(''));
            word = [];
        }
    }
    return out;
}, selector);

for (const font of ['', 'Verdana']) {
    test(`a long surname on a person's page${font ? ` (${font})` : ''}: no letter alone on a row, whatever the width`, async ({ page }) => {
        await tree(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        if (font) await page.addStyleTag({ content: `* { font-family: "${font}" !important; }` });
        await page.evaluate(() => (window.Strom.UI as unknown as { showPersonPage(id: string): void }).showPersonPage('p1'));
        await expect(page.locator('#person-page-modal .pp-name').first()).toBeVisible();
        const bad: string[] = [];
        for (const w of [360, 375, 390, 412, 430, 641, 700, 768, 820, 1024, 1280, 1440]) {
            await page.setViewportSize({ width: w, height: 900 });
            bad.push(...(await orphans(page, '#person-page-modal .pp-name, #person-page-modal .pp-ft-name')).map(o => `${w}: ${o}`));
        }
        expect(bad).toEqual([]);
        expect(await page.locator('#person-page-modal .pp-name').first().innerText()).toContain(SURNAME);
    });
}
