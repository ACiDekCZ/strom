import { test, expect, type Page } from '@playwright/test';
import { CONTRA_FEATURES, CONTRA_SOURCE, READS, contradiction, contradictionPage, openContradictionPage } from './house-contradiction-helpers.js';

/** A contradiction of a house on its page (spec 208 K2.4, K2.5): its source read again through a dialog, settled and that taken back. */

const row = (page: Page, id = 'u1') => page.locator(`#house-page-modal .hp-contra[data-unknown="${id}"]`);
const dialog = (page: Page) => page.locator('#house-reread-modal');
const TEXT = 'Nothing was found of the house for 1790–1810, yet a holder of 1801 comes from the same source.';

test.describe('a contradiction of a house', () => {
    test.use({ viewport: { width: 1280, height: 860 } });

    test('read again: the dialog has the source, the years and the estimate; bad years send nothing; then its state stands there', async ({ page }) => {
        const fake = await contradictionPage(page, [contradiction('u1', TEXT)]);
        await openContradictionPage(page);
        const again = row(page).locator('[data-hp-act="reread"]');
        await expect(again).toHaveText(/Read again…/);
        await expect(again.locator('.research-ai-badge')).toHaveCount(1);
        await expect(again.locator('.research-open-mark')).toHaveCount(0);
        await again.click();
        await expect(dialog(page)).toContainText(CONTRA_SOURCE);
        await expect(dialog(page).locator('#hrr-from')).toHaveValue('1790');
        await expect(dialog(page).locator('#hrr-to')).toHaveValue('1810');
        await expect(dialog(page).locator('#hrr-cost')).toHaveText(/about 15\s?min.*0\.6.*Uses the research agent’s AI subscription/);
        expect(fake.posts).toEqual([{ house: 'A0001', unknown: 'u1', preview: true }]);

        await dialog(page).locator('#hrr-from').fill('');
        await dialog(page).locator('#hrr-go').click();
        await expect(dialog(page).locator('#hrr-error')).toBeVisible();
        await expect(dialog(page).locator('#hrr-from')).toBeFocused();
        await dialog(page).locator('#hrr-from').fill('1820');
        await dialog(page).locator('#hrr-go').click();
        await expect(dialog(page).locator('#hrr-error')).toBeVisible();
        expect(fake.posts).toHaveLength(1);

        await dialog(page).locator('#hrr-from').fill('1795');
        await expect(dialog(page).locator('#hrr-error')).toBeHidden();
        await dialog(page).locator('#hrr-go').click();
        await expect(dialog(page)).toHaveCount(0);
        expect(fake.posts[1]).toEqual({ house: 'A0001', unknown: 'u1', from: 1795, to: 1810 });
        await expect(row(page).locator('.hp-reread-live')).toHaveText('the source will be read again: in the research queue');
        await expect(row(page).locator('[data-hp-act="reread"]')).toHaveCount(0);
        await expect(row(page)).toContainText(TEXT);
    });

    test('the dialog\'s × is as big as the title and level with the first line of the title', async ({ page }) => {
        await contradictionPage(page, [contradiction('u1', TEXT)]);
        await openContradictionPage(page);
        await row(page).locator('[data-hp-act="reread"]').click();
        await expect(dialog(page)).toBeVisible();
        for (const width of [1280, 1024, 390]) {
            await page.setViewportSize({ width, height: 860 });
            const m = await dialog(page).evaluate(el => {
                const x = el.querySelector<HTMLElement>('.close-btn')!;
                const h = el.querySelector<HTMLElement>('h2')!;
                const box = x.getBoundingClientRect();
                const line = parseFloat(getComputedStyle(h).lineHeight);
                return { off: box.top + box.height / 2 - (h.getBoundingClientRect().top + line / 2), size: parseFloat(getComputedStyle(x).fontSize), width: box.width, right: el.scrollWidth - el.clientWidth };
            });
            expect(m.size).toBe(24);
            expect(m.width).toBe(width > 1024 ? 32 : 44);
            expect(Math.abs(m.off)).toBeLessThanOrEqual(1.5);
            expect(m.right).toBeLessThanOrEqual(0);
        }
    });

    test('a refusal is said in the dialog in words, one that settled it meanwhile too; Escape closes only the dialog', async ({ page }) => {
        const fake = await contradictionPage(page, [contradiction('u1', TEXT)]);
        await openContradictionPage(page);
        await row(page).locator('[data-hp-act="reread"]').click();
        await expect(dialog(page).locator('#hrr-cost')).toContainText('15');
        for (const [status, body, words] of [
            [503, { error: 'research.busy', code: 'research.busy' }, /.+/],
            [500, { error: 'house.failed', code: 'house.failed' }, /.+/],
            [409, { error: 'house.reread.settled', code: 'house.reread.settled' }, /The contradiction is settled/],
            [400, { error: 'house.body', code: 'house.body', reasonCode: 'house.reread.none' }, /no longer has this contradiction/],
        ] as const) {
            fake.refuse = { status, body };
            await dialog(page).locator('#hrr-go').click();
            await expect(dialog(page).locator('#hrr-error')).toHaveText(words);
            await expect(dialog(page).locator('#hrr-error')).not.toContainText(/house\.|house.failed|research\.busy/);
        }
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        await expect(page.locator('#house-page-modal')).toBeVisible();
    });

    test('settled at once, its text and readings stay, nothing is offered; and that taken back', async ({ page }) => {
        const fake = await contradictionPage(page, [contradiction('u1', TEXT, { reread: { offer: true, years: { from: 1790, to: 1810 }, reads: READS } })]);
        await openContradictionPage(page);
        await expect(row(page).locator('.hp-reread-read')).toHaveCount(2);
        await expect(row(page).locator('.hp-reread-read').nth(1)).toContainText('1801 · found');
        const settle = row(page).locator('[data-hp-act="settle"]');
        await expect(settle).toHaveText('Settled');
        await expect(settle.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await settle.click();
        const back = row(page).locator('[data-hp-act="unsettle"]');
        await expect(back).toBeFocused();
        await expect(row(page).locator('[data-hp-act="reread"]')).toHaveCount(0);
        await expect(row(page).locator('.hp-settled')).toContainText('settled');
        await expect(row(page)).toContainText(TEXT);
        await expect(row(page).locator('.hp-reread-read')).toHaveCount(2);
        await back.click();
        await expect(row(page).locator('[data-hp-act="reread"]')).toBeVisible();
        expect(fake.posts).toEqual([{ house: 'A0001', unknown: 'u1', settled: true }, { house: 'A0001', unknown: 'u1', settled: false }]);
    });

    test('a research without the feature shows the text alone', async ({ page }) => {
        await contradictionPage(page, [contradiction('u1', TEXT)], CONTRA_FEATURES.filter(f => f !== 'house.reread'));
        await openContradictionPage(page);
        await expect(row(page)).toContainText(TEXT);
        await expect(row(page).locator('button')).toHaveCount(0);
    });
});
