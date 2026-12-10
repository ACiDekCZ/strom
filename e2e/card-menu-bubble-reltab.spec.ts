import { test, expect } from '@playwright/test';
import { openApp, seedTree } from './helpers.js';

/**
 * UX review 1210 (O5): the card's hover bubble does not stand beside the
 * person's menu once the menu is open.
 */
const FAMILY = {
    oskar: { firstName: 'Oskar', lastName: 'Vendrell', gender: 'male', partners: ['mira'] },
    mira: { firstName: 'Mira', lastName: 'Saltholm', gender: 'female', partners: ['oskar'] },
    lea: { firstName: 'Lea', lastName: 'Vendrell', gender: 'female', parents: ['oskar', 'mira'] },
} as const;

const cardOf = (page: import('@playwright/test').Page, id: string) => page.locator(`#tree-canvas .person-card[data-id="${id}"]`);

test('the card\'s bubble hides while the person\'s menu is open', async ({ page }) => {
    await openApp(page);
    await seedTree(page, FAMILY as never, 'Vendrell', 'oskar');
    const card = cardOf(page, 'oskar');
    await card.locator('.name').hover();
    await expect(card.locator('.card-tooltip')).toBeVisible();
    await card.locator('.name').click();
    await expect(page.locator('.context-menu.person-menu')).toBeVisible();
    // The pointer is still on the card: without the menu its bubble would stand.
    await expect(card).toHaveCount(1);
    expect(await card.evaluate(c => c.matches(':hover'))).toBe(true);
    await expect(card.locator('.card-tooltip')).toBeHidden();
    // The menu closed: the bubble is back on hover.
    await page.keyboard.press('Escape');
    await expect(page.locator('.context-menu.person-menu')).toHaveCount(0);
    await card.locator('.name').hover({ position: { x: 3, y: 3 } });
    await expect(card.locator('.card-tooltip')).toBeVisible();
});
