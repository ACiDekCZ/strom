/** The poster of a tree of thousands of cards: it opens the print with every sheet whole, or says that it cannot. */

import { test, expect } from '@playwright/test';
import { card, openApp } from './helpers.js';
import { printsWholeLargePoster } from './large-poster.js';

test('a poster of more than three thousand cards at its full size opens the print', async ({ page }) => {
    await printsWholeLargePoster(page);
});

test('a poster that cannot be made ready says so, prints nothing and leaves the page as it was', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    const printed = await page.evaluate(async () => {
        let opened = 0;
        window.print = () => { opened++; };
        // An address no image loads from.
        URL.createObjectURL = () => 'blob:null/none';
        window.Strom.UI.showPosterDialog();
        void window.Strom.UI.printPosterPdf();
        await new Promise(r => setTimeout(r, 500));
        return opened;
    });
    const alert = page.locator('#confirmation-modal');
    await expect(alert).toBeVisible();
    await expect(alert).toContainText('could not be prepared for printing');
    expect(printed).toBe(0);
    await expect(page.locator('#poster-print')).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveClass(/poster-printing/);
});
