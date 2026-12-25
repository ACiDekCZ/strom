import { test, expect } from '@playwright/test';
import { openApp, card } from './helpers.js';
import { SLIDESHOW_TEMPO } from '../src/slideshow-tempo.js';

/** The longest stop with its fades, and a little more. Run on Playwright's clock. */
const PAST_ONE_STOP_MS = SLIDESHOW_TEMPO.maxMs + SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs + 500;
const NAME = '.sst-slide:not(.is-out) .sst-person-name';

/** Slideshow / TV mode: hands-off flight through the tree. */
test('slideshow spotlights each stop, hides the chrome and is keyboard driven', async ({ page }) => {
    await page.clock.install();
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    await page.evaluate(() => window.Strom.UI.startSlideshow());
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
    // The tree's chrome steps aside; the stop's text takes over.
    await expect(page.locator('.toolbar')).toBeHidden();
    await expect(page.locator('.zoom-controls')).toBeHidden();
    await expect(page.locator(NAME)).toBeVisible();
    // Exactly one card is spotlighted.
    await expect.poll(() => page.locator('.person-card.slideshow-current').count()).toBe(1);
    const first = await page.locator(NAME).textContent();

    // Arrow keys move the show and the spotlight follows.
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.locator(NAME).textContent()).not.toBe(first);
    await expect(page.locator('.person-card.slideshow-current')).toHaveCount(1);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => page.locator(NAME).textContent()).toBe(first);

    // Playing, a stop's time moves the show on by itself.
    await page.clock.fastForward(PAST_ONE_STOP_MS);
    await expect.poll(() => page.locator(NAME).textContent()).not.toBe(first);

    // Space pauses (no auto-advance while paused, for longer than any stop).
    await page.keyboard.press(' ');
    await expect(page.locator('body')).toHaveClass(/slideshow-paused/);
    // The pause button draws its two bars, or the triangle (SVG in the text colour), no ⏸ emoji.
    const pauseBtn = page.locator('#slideshow-pause');
    await expect(pauseBtn.locator('svg')).toHaveCount(2);
    await expect(page.locator('.sst-paused')).toBeVisible();
    expect(await pauseBtn.textContent()).not.toMatch(/[\u23F8\u23EF\uFE0F]|\p{Emoji_Presentation}/u);
    const held = await page.locator(NAME).textContent();
    await page.clock.fastForward(PAST_ONE_STOP_MS);
    await expect(page.locator(NAME)).toHaveText(held!);

    // Esc leaves and restores the app; the spotlight is cleaned up.
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
    await expect(page.locator('.toolbar')).toBeVisible();
    await expect(page.locator('.person-card.slideshow-current')).toHaveCount(0);
});

test('slideshow started from the fan view runs in Family and restores the fan on exit', async ({ page }) => {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    // Enter a standalone view (fan) — it draws into its own container and the
    // tree canvas (with the person cards) is hidden.
    await page.locator('#view-mode-fan').click();
    await expect(page.locator('#fan-container .fan-svg')).toBeVisible();
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('fan');

    // Starting the show from the fan view switches to Family (so it has cards
    // to fly to) and tells the user with a toast.
    await page.evaluate(() => window.Strom.UI.startSlideshow());
    await expect(page.locator('.toast')).toContainText(/Family view/i);
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('family');
    // The show actually plays: exactly one card is spotlighted.
    await expect.poll(() => page.locator('.person-card.slideshow-current').count()).toBe(1);

    // Leaving restores the fan view the user came from.
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
    await expect(page.locator('#fan-container .fan-svg')).toBeVisible();
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('fan');
});

test('one person alone is a show too', async ({ page }) => {
    await openApp(page);
    await page.evaluate(() => window.Strom.UI.showAddPersonModal());
    await page.locator('#input-firstname').fill('Solo');
    await page.locator('#input-lastname').fill('Person');
    await page.locator('#person-modal').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(card(page, 'Solo')).toBeVisible();

    await page.evaluate(() => window.Strom.UI.startSlideshow());
    await expect(page.locator(NAME)).toHaveText('Solo Person');
    await expect(page.locator('.sst-position')).toBeEmpty();
});
