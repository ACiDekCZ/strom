import { test, expect, Page } from '@playwright/test';
import { openApp, card, seedTree } from './helpers.js';

/**
 * The Fan view's interaction (spec 029 §5, §1.7, §7.2, spec 158): a click
 * opens the sector's menu (a context menu with a mouse, a bottom sheet on
 * touch, also after a long press), re-centring from its first item with a
 * way back and to the original person, the first occurrence of a repeated
 * ancestor and the keys.
 */

/**
 * Oskar's grandfather Kaspar and grandmother Greta are siblings: their
 * parents Anton and Lina come twice (no. 8 and 9, again as no. 14 and 15).
 */
const IMPLEX = {
    oskar: { firstName: 'Oskar', lastName: 'Velden', parents: ['emil', 'rosa'] },
    emil: { firstName: 'Emil', lastName: 'Velden', parents: ['kaspar', 'ida'], partners: ['rosa'] },
    rosa: { firstName: 'Rosa', lastName: 'Brakel', gender: 'female' as const, parents: ['bruno', 'greta'], partners: ['emil'] },
    kaspar: { firstName: 'Kaspar', lastName: 'Velden', parents: ['anton', 'lina'], partners: ['ida'] },
    ida: { firstName: 'Ida', lastName: 'Ostring', gender: 'female' as const, partners: ['kaspar'] },
    bruno: { firstName: 'Bruno', lastName: 'Brakel', partners: ['greta'] },
    greta: { firstName: 'Greta', lastName: 'Velden', gender: 'female' as const, parents: ['anton', 'lina'], partners: ['bruno'] },
    anton: { firstName: 'Anton', lastName: 'Velden', partners: ['lina'] },
    lina: { firstName: 'Lina', lastName: 'Sorel', gender: 'female' as const, partners: ['anton'] },
};

async function openImplexFan(page: Page): Promise<void> {
    await openApp(page);
    await seedTree(page, IMPLEX, 'Velden', 'oskar');
    await page.evaluate(() => {
        window.Strom.TreeRenderer.setFanGenerations(4);
        window.Strom.UI.setDisplayViewMode('fan');
    });
    await expect(page.locator('#fan-chart .fan-svg')).toBeVisible();
    await expect(focusDisc(page)).toContainText('Oskar');
}

async function openSampleFan(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('fan'));
    await expect(focusDisc(page)).toContainText('Johan');
}

const focusDisc = (page: Page) => page.locator('#fan-chart [data-fan-key="f"]');
const pill = (page: Page) => page.locator('#fan-origin-pill');

/** The main window's selection as its tree remembers it. */
const selRef = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    return (S.SettingsManager.getSelectionForTree(S.DataManager.getCurrentTreeId()) as { ref: Record<string, unknown> } | null)?.ref ?? null;
});

/** A screen point inside a sector (by its key), clear of its labels. */
async function keyPoint(page: Page, key: string): Promise<{ x: number; y: number }> {
    const p = await page.evaluate((k) => {
        const g = document.querySelector<SVGGElement>(`#fan-chart [data-fan-key="${k}"]`);
        if (!g) return null;
        const chart = document.getElementById('fan-chart')!.getBoundingClientRect();
        const r = g.getBoundingClientRect();
        const left = Math.max(r.left, chart.left), right = Math.min(r.right, chart.right);
        const top = Math.max(r.top, chart.top), bottom = Math.min(r.bottom, chart.bottom);
        for (let i = 0; i < 9; i++) {
            for (let j = 0; j < 9; j++) {
                const x = left + (right - left) * (0.5 + (j % 2 ? 1 : -1) * Math.ceil(j / 2) * 0.1);
                const y = top + (bottom - top) * (0.5 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.1);
                if (g.contains(document.elementFromPoint(x, y))) return { x, y };
            }
        }
        return null;
    }, key);
    expect(p, `a point inside sector ${key}`).not.toBeNull();
    return p!;
}

/** Wait until no re-centring animation runs (taps are ignored meanwhile). */
async function settled(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('.fan-swap-old').length
        + (document.getElementById('fan-chart')?.getAnimations().length ?? 0))).toBe(0);
}

/**
 * Re-centre by a click (spec 158): the click opens the menu, Enter runs its
 * preselected first item (Re-centre; at the centre the step back).
 */
async function tapKey(page: Page, key: string): Promise<void> {
    await settled(page);
    const p = await keyPoint(page, key);
    await page.mouse.click(p.x, p.y);
    const first = page.locator('.fan-menu [role="menuitem"]').first();
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute('data-fan-menu', key === 'f' ? 'back' : 'recenter');
    await page.keyboard.press('Enter');
    await expect(page.locator('.fan-menu')).toHaveCount(0);
}

test('fan: re-centring from the click menu animates, the centre menu steps back (1031, 158)', async ({ page }) => {
    // The suite runs with reduced motion: this test wants the swap.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    await page.evaluate(() => {
        const w = window as unknown as { __swapSeen: boolean };
        w.__swapSeen = false;
        new MutationObserver(() => { if (document.querySelector('.fan-swap-old')) w.__swapSeen = true; })
            .observe(document.getElementById('fan-stage')!, { childList: true });
    });
    await expect(pill(page)).toBeHidden();
    await expect(page.locator('#fan-chart .fan-back')).toHaveCount(0);

    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Emil');
    expect(await page.evaluate(() => (window as unknown as { __swapSeen: boolean }).__swapSeen)).toBe(true);
    await expect(pill(page)).toBeVisible();
    await expect(pill(page)).toHaveAttribute('aria-label', 'Original person: Oskar Velden');
    await expect(page.locator('#fan-chart .fan-back')).toHaveText('↶ back');
    await expect(focusDisc(page).locator('title')).toContainText('Back: Oskar Velden');

    // The disc goes back one step: no way back is left, the pill fades.
    await tapKey(page, 'f');
    await expect(focusDisc(page)).toContainText('Oskar');
    await expect(page.locator('#fan-chart .fan-back')).toHaveCount(0);
    await expect(pill(page)).toBeHidden();
});

test('fan: re-centring is the same short cross-fade both ways, without any change of size (1105)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    // Note every animation of the swap: its keyframes and duration.
    await page.evaluate(() => {
        const w = window as unknown as { __anims: { transform: boolean; ms: number }[] };
        w.__anims = [];
        const orig = Element.prototype.animate;
        Element.prototype.animate = function (this: Element, frames: Keyframe[] | PropertyIndexedKeyframes | null, opts?: number | KeyframeAnimationOptions) {
            if (this.id === 'fan-chart' || this.classList.contains('fan-swap-old')) {
                const list = Array.isArray(frames) ? frames : [];
                w.__anims.push({ transform: list.some(f => 'transform' in f), ms: typeof opts === 'number' ? opts : Number(opts?.duration ?? 0) });
            }
            return orig.call(this, frames, opts);
        };
    });
    const count = () => page.evaluate(() => (window as unknown as { __anims: unknown[] }).__anims.length);
    const take = async () => {
        // A tap is decided after a short wait: wait for the swap's two animations.
        await expect.poll(count).toBeGreaterThanOrEqual(2);
        await settled(page);
        return page.evaluate(() => {
            const w = window as unknown as { __anims: { transform: boolean; ms: number }[] };
            const out = w.__anims; w.__anims = []; return out;
        });
    };
    const fade = [{ transform: false, ms: 150 }, { transform: false, ms: 150 }];
    // A sector, twice.
    await tapKey(page, 'a2');
    expect(await take()).toEqual(fade);
    await expect(focusDisc(page)).toContainText('Emil');
    await tapKey(page, 'a2');
    expect(await take()).toEqual(fade);
    await expect(focusDisc(page)).toContainText('Kaspar');
    // Back.
    await tapKey(page, 'f');
    expect(await take()).toEqual(fade);
    await expect(focusDisc(page).locator('title')).toContainText('Back: Oskar Velden');
    // The original person.
    await pill(page).click();
    expect(await take()).toEqual(fade);
    await expect(focusDisc(page)).toContainText('Oskar');
    await expect(pill(page)).toBeHidden();
});

test('fan: the original person pill returns and clears the way back; leaving the view forgets it (1031)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Emil');
    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Kaspar');
    await expect(pill(page)).toContainText('Oskar Velden');

    await settled(page);
    await pill(page).click();
    await expect(focusDisc(page)).toContainText('Oskar');
    await expect(pill(page)).toBeHidden();
    await expect(page.locator('#fan-chart .fan-back')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getFanView()!.getHistory().length)).toBe(0);

    // Another view and back: the fan opens on the current person with no way back.
    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Emil');
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('family'));
    await expect(page.locator('#fan-container')).toBeHidden();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('fan'));
    await expect(focusDisc(page)).toContainText('Emil');
    await expect(pill(page)).toBeHidden();
    await expect(page.locator('#fan-chart .fan-back')).toHaveCount(0);
    expect(await page.evaluate(() => window.Strom.TreeRenderer.getFanView()!.getOrigin())).toBe('emil');
});

test('fan: the right click menu re-centres, opens the detail and the page; Esc puts the focus back (1031)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    const menu = page.locator('.fan-menu');

    let p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(menu).toBeVisible();
    await expect(menu.locator('.fan-menu-head')).toContainText('Rosa Brakel');
    await expect(menu.locator('.fan-menu-head')).toContainText('no. 3');
    await expect(menu.locator('[role="menuitem"]')).toHaveText(['Re-centreEnter', 'Person details', 'Person page', 'Select›']);
    // At the cursor (+10 px).
    const left = await menu.evaluate(el => parseFloat(el.style.left));
    expect(Math.abs(left - (p.x + 10))).toBeLessThan(2);
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-fan-key'))).toBe('a3');

    await page.mouse.click(p.x, p.y, { button: 'right' });
    await menu.locator('[data-fan-menu="detail"]').click();
    await expect(page.locator('#person-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#person-modal')).toBeHidden();

    await page.mouse.click(p.x, p.y, { button: 'right' });
    await menu.locator('[data-fan-menu="page"]').click();
    await expect(page.locator('#person-page-modal')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#person-page-modal')).toHaveCount(0);

    // The focus disc has no "Re-centre"; a click outside closes the menu without a tap.
    p = await keyPoint(page, 'f');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(menu.locator('[role="menuitem"]')).toHaveText(['Person details', 'Person page', 'Select›']);
    await expect(menu.locator('.fan-menu-head')).toContainText('no. 1');
    const a2 = await keyPoint(page, 'a2');
    await page.mouse.click(a2.x, a2.y);
    await expect(menu).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(focusDisc(page)).toContainText('Oskar');

    p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await menu.locator('[data-fan-menu="recenter"]').click();
    await expect(focusDisc(page)).toContainText('Rosa');
});

test('fan: a left click opens the menu at the cursor with Re-centre preselected; Esc, a click beside and a double click take no step (158)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    const menu = page.locator('.fan-menu');

    // The click: the same menu as the right click, at the cursor, who was clicked in its head.
    let p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y);
    await expect(menu).toBeVisible();
    await expect(menu.locator('.fan-menu-name')).toHaveText('Rosa Brakel');
    await expect(menu.locator('.fan-menu-sub')).toHaveText('mother · no. 3');
    await expect(menu.locator('[role="menuitem"]')).toHaveText(['Re-centreEnter', 'Person details', 'Person page', 'Select›']);
    await expect(menu.locator('[data-fan-menu="recenter"]')).toBeFocused();
    // Preselected is seen too (not only after a key).
    expect(await menu.locator('[data-fan-menu="recenter"]').evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe('rgba(0, 0, 0, 0)');
    const left = await menu.evaluate(el => parseFloat(el.style.left));
    expect(Math.abs(left - (p.x + 10))).toBeLessThan(2);
    // Esc closes it, nothing else happens.
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await page.waitForTimeout(400);
    await expect(focusDisc(page)).toContainText('Oskar');

    // A click beside the menu closes it without a menu or a step of its own.
    await page.mouse.click(p.x, p.y);
    await expect(menu).toBeVisible();
    const a2 = await keyPoint(page, 'a2');
    await page.mouse.click(a2.x, a2.y);
    await expect(menu).toHaveCount(0);
    await page.waitForTimeout(500);
    await expect(menu).toHaveCount(0);
    await expect(focusDisc(page)).toContainText('Oskar');

    // A double click is no re-centring (and no menu).
    await page.mouse.dblclick(a2.x, a2.y);
    await page.waitForTimeout(500);
    await expect(menu).toHaveCount(0);
    await expect(focusDisc(page)).toContainText('Oskar');
    await page.locator('#fan-zoom-controls [data-fan-zoom-act="fit"]').click();
    await settled(page);

    // Re-centre from the menu by the mouse.
    p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y);
    await menu.locator('[data-fan-menu="recenter"]').click();
    await expect(focusDisc(page)).toContainText('Rosa');

    // The centre: its own menu with the step back first (no Re-centre).
    await settled(page);
    p = await keyPoint(page, 'f');
    await page.mouse.click(p.x, p.y);
    await expect(menu.locator('.fan-menu-name')).toHaveText('Rosa Brakel');
    await expect(menu.locator('[role="menuitem"]')).toHaveText(['Back: Oskar VeldenEnter', 'Person details', 'Person page', 'Select›']);
    await expect(menu.locator('[data-fan-menu="back"]')).toBeFocused();
    await menu.locator('[data-fan-menu="back"]').click();
    await expect(focusDisc(page)).toContainText('Oskar');
    await expect(page.locator('#fan-chart .fan-back')).toHaveCount(0);
});

test('fan: a long name in the menu header wraps instead of being cut (1031)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, { ...IMPLEX, rosa: { ...IMPLEX.rosa, firstName: 'Wilhelmina', lastName: 'Quellbach-Tarnholm' } }, 'Velden', 'oskar');
    await page.evaluate(() => {
        window.Strom.TreeRenderer.setFanGenerations(4);
        window.Strom.UI.setDisplayViewMode('fan');
    });
    await expect(focusDisc(page)).toContainText('Oskar');
    const p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    const name = page.locator('.fan-menu .fan-menu-name');
    await expect(name).toHaveText('Wilhelmina Quellbach-Tarnholm');
    expect(await name.evaluate(el => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= el.closest('.fan-menu')!.getBoundingClientRect().right)).toBe(true);
});

test('fan: a long "Back: …" in the centre menu wraps inside its row\'s padding (158)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, { ...IMPLEX, oskar: { ...IMPLEX.oskar, firstName: 'Oskar Valentin Leopold', lastName: 'Velden-Quellbach' } }, 'Velden', 'oskar');
    await page.evaluate(() => {
        window.Strom.TreeRenderer.setFanGenerations(4);
        window.Strom.UI.setDisplayViewMode('fan');
    });
    await expect(focusDisc(page)).toContainText('Oskar');
    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Emil');
    await settled(page);
    const p = await keyPoint(page, 'f');
    await page.mouse.click(p.x, p.y);
    const back = page.locator('.fan-menu [data-fan-menu="back"]');
    await expect(back).toContainText('Oskar Valentin Leopold Velden-Quellbach');
    const box = await back.evaluate((el) => {
        const r = el.getBoundingClientRect(), t = el.querySelector('span')!.getBoundingClientRect();
        const k = el.querySelector('.menu-kbd')?.getBoundingClientRect();
        return { h: r.height, top: t.top - r.top, bottom: r.bottom - t.bottom, right: r.right - t.right, kbd: k ? k.left - t.right : null };
    });
    // Two lines or more, the text clear of the row's edges, the key beside it.
    expect(box.h).toBeGreaterThan(40);
    expect(box.top).toBeGreaterThanOrEqual(4);
    expect(box.bottom).toBeGreaterThanOrEqual(4);
    expect(box.kbd).not.toBeNull();
    expect(box.kbd!).toBeGreaterThanOrEqual(4);
});

test('fan: a repeated ancestor shows its first occurrence, outlined and panned into view (1031)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    await expect(page.locator('#fan-chart [data-fan-key="a14"]')).toHaveAttribute('data-fan-repeat-of', 'a8');

    // Hover on the repeat outlines the first occurrence.
    let p = await keyPoint(page, 'a14');
    await page.mouse.move(p.x, p.y);
    await expect(page.locator('#fan-chart .fan-mark-hint')).toHaveCount(1);
    await page.mouse.move(5, 5);

    // Zoomed in on the repeat: the first occurrence lies outside the view.
    await page.evaluate(() => {
        const v = window.Strom.TreeRenderer.getFanView()!;
        const s = v.getModel()!.sectors.find(x => x.key === 'a14')!;
        const r = (s.r1 + s.r2) / 2, a = ((s.lo + s.hi) / 2) * Math.PI / 180;
        v.getZoom()!.setView({ z: 6, cx: r * Math.cos(a), cy: -r * Math.sin(a) });
    });
    const before = (await page.locator('#fan-chart .fan-svg').getAttribute('viewBox'))!.split(' ').map(Number);
    p = await keyPoint(page, 'a14');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await expect(page.locator('.fan-menu [role="menuitem"]').last()).toHaveText('Show first occurrence (no. 8)');
    await page.locator('.fan-menu [data-fan-menu="first"]').click();
    await expect(page.locator('#fan-chart .fan-mark')).toHaveCount(1);
    await expect.poll(async () => {
        const vb = (await page.locator('#fan-chart .fan-svg').getAttribute('viewBox'))!.split(' ').map(Number);
        return Math.abs(vb[0] - before[0]) > before[2] * 0.5 && Math.abs(vb[2] - before[2]) < 0.5;
    }).toBe(true);
    // The outline goes after 1.8 s.
    await expect(page.locator('#fan-chart .fan-mark')).toHaveCount(0, { timeout: 4000 });
});

test('fan: keys move between sectors, Enter re-centres, Backspace steps back, Shift+F10 opens the menu (1031)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    const active = () => page.evaluate(() => document.activeElement?.getAttribute('data-fan-key') ?? document.activeElement?.id);

    await page.locator('#fan-chart').focus();
    // Arrows on the stage itself pan the view.
    const vb0 = await page.locator('#fan-chart .fan-svg').getAttribute('viewBox');
    await page.keyboard.press('+');
    await expect.poll(() => page.locator('#fan-chart .fan-svg').getAttribute('viewBox')).not.toBe(vb0);
    await page.keyboard.press('0');

    await page.keyboard.press('Tab');
    await expect.poll(active).toBe('f');
    await expect(page.locator('#fan-chart [tabindex="0"]')).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect.poll(active).toBe('a2');
    await page.keyboard.press('ArrowRight');
    await expect.poll(active).toBe('a3');
    await page.keyboard.press('ArrowDown');
    await expect.poll(active).toBe('f');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowUp');
    await expect.poll(active).toBe('a4');
    await expect(page.locator('#fan-chart [data-fan-key="a4"]')).toHaveAttribute('tabindex', '0');

    await page.keyboard.press('Enter');
    await expect(focusDisc(page)).toContainText('Kaspar');
    await expect.poll(active).toBe('f');
    await settled(page);
    await page.keyboard.press('Backspace');
    await expect(focusDisc(page)).toContainText('Oskar');

    await settled(page);
    await page.keyboard.press('ArrowUp');
    await expect.poll(active).toBe('a2');
    await page.keyboard.press('Shift+F10');
    await expect(page.locator('.fan-menu')).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-fan-menu'))).toBe('recenter');
    await page.keyboard.press('ArrowDown');
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('data-fan-menu'))).toBe('detail');
    await page.keyboard.press('Escape');
    await expect(page.locator('.fan-menu')).toHaveCount(0);
    await expect.poll(active).toBe('a2');
});

test('fan: with reduced motion the fans swap at once (1031)', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });  // the suite's default, stated
    await page.setViewportSize({ width: 1440, height: 900 });
    await openSampleFan(page);
    await page.evaluate(() => {
        const w = window as unknown as { __swapSeen: boolean };
        w.__swapSeen = false;
        new MutationObserver(() => { if (document.querySelector('.fan-swap-old')) w.__swapSeen = true; })
            .observe(document.getElementById('fan-stage')!, { childList: true });
    });
    await tapKey(page, 'a2');
    await expect(focusDisc(page)).toContainText('Peter');
    expect(await page.evaluate(() => (window as unknown as { __swapSeen: boolean }).__swapSeen)).toBe(false);
    expect(await page.evaluate(() => document.getElementById('fan-chart')!.getAnimations().length)).toBe(0);
    // Straight back (no animation to wait for).
    await page.keyboard.press('Backspace');
    await expect(focusDisc(page)).toContainText('Johan');
});

test('fan: Select › of a sector\'s menu has the tree\'s rows; Family selects the person\'s family, Clear the selection then stands below it (spec 166 N7)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    const menu = page.locator('.fan-menu:not(.fan-submenu)');
    const flyout = page.locator('.fan-submenu');

    let p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    const select = menu.locator('[data-fan-menu="select"]');
    await expect(select).toHaveAttribute('aria-haspopup', 'menu');
    // The keys: → opens the flyout on its first row, ← closes it back onto "Select".
    await select.focus();
    await page.keyboard.press('ArrowRight');
    await expect(flyout).toBeVisible();
    await expect(select).toHaveAttribute('aria-expanded', 'true');
    await expect(flyout.locator('[role="menuitem"]').first()).toBeFocused();
    // The same rows as the tree's person menu: family lines, ancestors, descendants, the person's family with its count.
    await expect(flyout.locator('[role="menuitem"]')).toContainText(['Ancestors', 'Descendants', 'Family']);
    await expect(flyout.locator('[role="menuitem"]').last()).toContainText('5');
    // Beside the menu, inside the window.
    const mb = (await menu.boundingBox())!, fb = (await flyout.boundingBox())!;
    expect(fb.x >= mb.x + mb.width || fb.x + fb.width <= mb.x).toBe(true);
    expect(fb.x + fb.width).toBeLessThanOrEqual(1440);
    await page.keyboard.press('ArrowLeft');
    await expect(flyout).toHaveCount(0);
    await expect(select).toBeFocused();
    await expect(menu).toBeVisible();

    // A click opens it again; Family selects Rosa's family and closes both.
    await select.click();
    await flyout.locator('[role="menuitem"]', { hasText: 'Family' }).click();
    await expect(menu).toHaveCount(0);
    await expect(flyout).toHaveCount(0);
    expect(await selRef(page)).toEqual({ kind: 'family', personId: 'rosa' });

    // Rosa in the selection: "Clear the selection" after Select ›.
    p = await keyPoint(page, 'a3');
    await page.mouse.click(p.x, p.y, { button: 'right' });
    const clear = menu.locator('[data-fan-menu="select-clear"]');
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(menu).toHaveCount(0);
    expect(await selRef(page)).toBeNull();
});

test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

    /** Hold a finger on a sector until its sheet opens, then lift it. */
    async function longPress(page: Page, key: string): Promise<void> {
        const p = await keyPoint(page, key);
        const fire = (type: string) => page.evaluate(({ type, x, y }) => {
            const el = document.elementFromPoint(x, y) ?? document.getElementById('fan-chart')!;
            el.dispatchEvent(new PointerEvent(type, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerdown' ? 1 : 0 }));
        }, { type, ...p });
        await fire('pointerdown');
        await expect(page.locator('.fan-menu-sheet .bottom-sheet')).toBeVisible();
        await fire('pointerup');
    }

    test('fan: a tap opens the sector sheet, a tap on the centre its sheet with the step back (158)', async ({ page }) => {
        await openImplexFan(page);
        const sheet = page.locator('.fan-menu-sheet .bottom-sheet');
        let p = await keyPoint(page, 'a2');
        await page.touchscreen.tap(p.x, p.y);
        await expect(sheet).toBeVisible();
        await expect(page.locator('.fan-menu')).toHaveCount(0);
        await expect(sheet.locator('.bottom-sheet-menu-title')).toHaveText('Emil Velden');
        await expect(sheet.locator('.bottom-sheet-menu-sub')).toContainText('father');
        await expect(sheet.locator('.bottom-sheet-item')).toHaveText(['Re-centre', 'Person details', 'Person page', 'Select›', 'Cancel']);
        await sheet.locator('#fan-menu-cancel').click();
        await expect(sheet).toHaveCount(0);
        await page.waitForTimeout(400);
        await expect(focusDisc(page)).toContainText('Oskar');

        p = await keyPoint(page, 'a2');
        await page.touchscreen.tap(p.x, p.y);
        await page.locator('#fan-menu-recenter').click();
        await expect(focusDisc(page)).toContainText('Emil');

        await settled(page);
        // A tap just after a sheet closed belongs to the sheet (ignored for 400 ms).
        await page.waitForTimeout(500);
        p = await keyPoint(page, 'f');
        await page.touchscreen.tap(p.x, p.y);
        await expect(sheet.locator('.bottom-sheet-item')).toHaveText(['Back: Oskar Velden', 'Person details', 'Person page', 'Select›', 'Cancel']);
        await page.locator('#fan-menu-back').click();
        await expect(focusDisc(page)).toContainText('Oskar');
    });

    test('fan: Select › on the sheet opens its second page; Family there selects the person\'s family (spec 166 N7)', async ({ page }) => {
        await openImplexFan(page);
        const sheet = page.locator('.fan-menu-sheet .bottom-sheet');
        const p = await keyPoint(page, 'a3');
        await page.touchscreen.tap(p.x, p.y);
        await expect(sheet).toBeVisible();
        await sheet.locator('#fan-menu-select').click();
        const sub = sheet.locator('.bottom-sheet-subpage');
        await expect(sub).toBeVisible();
        await sub.getByRole('menuitem', { name: /Family/ }).click();
        await expect(sheet).toHaveCount(0);
        expect(await selRef(page)).toEqual({ kind: 'family', personId: 'rosa' });
    });

    test('fan: a long press opens the sector sheet; Details and Page open the person (1031)', async ({ page }) => {
        await openImplexFan(page);
        await longPress(page, 'a2');
        const sheet = page.locator('.fan-menu-sheet .bottom-sheet');
        await expect(sheet.locator('.bottom-sheet-menu-title')).toHaveText('Emil Velden');
        await expect(sheet.locator('.bottom-sheet-menu-sub')).toContainText('no. 2');
        await expect(sheet.locator('.bottom-sheet-item')).toHaveText(['Re-centre', 'Person details', 'Person page', 'Select›', 'Cancel']);
        await expect(page.locator('.fan-press-ring')).toBeVisible();

        await sheet.locator('#fan-menu-cancel').click();
        await expect(sheet).toHaveCount(0);
        await expect(page.locator('.fan-press-ring')).toHaveCount(0);
        await expect(focusDisc(page)).toContainText('Oskar');

        await longPress(page, 'a2');
        await page.locator('#fan-menu-detail').click();
        await expect(page.locator('#person-modal')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('#person-modal')).toBeHidden();

        await longPress(page, 'a2');
        await page.locator('#fan-menu-page').click();
        await expect(page.locator('#person-page-modal')).toBeVisible();
    });
});

/**
 * Real touches (CDP): the browser's own pointer events with their implicit
 * capture, touch-action and timing, unlike a dispatched PointerEvent.
 */
for (const [w, h] of [[390, 844], [844, 390]]) {
    test.describe(`touch ${w}×${h}`, () => {
        test.use({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });

        test(`fan: one finger pans the zoomed fan smoothly; a tap opens the sheet to re-centre from, a long press too at ${w}×${h} (1101, 158)`, async ({ page }) => {
            await openImplexFan(page);
            const cdp = await page.context().newCDPSession(page);
            const touch = (type: string, points: Array<{ x: number; y: number }>) =>
                cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1 })) });
            const viewBox = async () => (await page.locator('#fan-chart .fan-svg').getAttribute('viewBox'))!.split(' ').map(Number);
            const box = (await page.locator('#fan-chart').boundingBox())!;
            const cx = box.x + box.width / 2, cy = box.y + box.height / 2;

            // Pinch in.
            await touch('touchStart', [{ x: cx - 20, y: cy }, { x: cx + 20, y: cy }]);
            for (let i = 1; i <= 10; i++) await touch('touchMove', [{ x: cx - 20 - i * 6, y: cy }, { x: cx + 20 + i * 6, y: cy }]);
            await touch('touchEnd', []);
            await page.waitForTimeout(400);
            const zoomed = await viewBox();
            expect(zoomed[2]).toBeLessThan(box.width);

            // One finger: every step moves the view the same way, no jump, no freeze after the first one.
            const xs: number[] = [];
            await touch('touchStart', [{ x: cx, y: cy }]);
            for (let i = 1; i <= 16; i++) {
                await touch('touchMove', [{ x: cx - i * 6, y: cy - i * 2 }]);
                await page.evaluate(() => new Promise(requestAnimationFrame));
                xs.push((await viewBox())[0]);
            }
            await touch('touchEnd', []);
            const steps = xs.slice(1).map((x, i) => x - xs[i]);
            expect(steps.filter(d => d > 0.01).length, `steps ${steps.join(', ')}`).toBeGreaterThanOrEqual(12);
            expect(steps.every(d => d >= -0.01), `steps ${steps.join(', ')}`).toBe(true);
            const moving = steps.filter(d => d > 0.01);
            expect(Math.max(...moving), `steps ${steps.join(', ')}`).toBeLessThan(3 * Math.min(...moving));
            expect(xs[xs.length - 1]).toBeGreaterThan(zoomed[0]);
            // The drag did not re-centre.
            await page.waitForTimeout(350);
            await expect(focusDisc(page)).toContainText('Oskar');

            // A tap on a sector opens its sheet (spec 158); Re-centre there re-centres.
            await settled(page);
            const p = await keyPoint(page, 'a2');
            await touch('touchStart', [p]);
            await touch('touchEnd', []);
            await expect(page.locator('.fan-menu-sheet .bottom-sheet')).toBeVisible();
            await expect(focusDisc(page)).toContainText('Oskar');
            await page.locator('#fan-menu-recenter').click();
            await expect(focusDisc(page)).toContainText('Emil');

            // A long press still opens the sheet.
            await settled(page);
            const q = await keyPoint(page, 'a2');
            await touch('touchStart', [q]);
            await expect(page.locator('.fan-menu-sheet .bottom-sheet')).toBeVisible();
            await touch('touchEnd', []);
        });

        test(`fan: one finger pans the whole fan without a zoom too, never off the screen; a tap opens the sheet to re-centre from at ${w}×${h} (1101, 158)`, async ({ page }) => {
            await openImplexFan(page);
            const cdp = await page.context().newCDPSession(page);
            const touch = (type: string, points: Array<{ x: number; y: number }>) =>
                cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1 })) });
            const viewBox = async () => (await page.locator('#fan-chart .fan-svg').getAttribute('viewBox'))!.split(' ').map(Number);
            const box = (await page.locator('#fan-chart').boundingBox())!;
            const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
            const whole = await viewBox();

            // One finger at the whole fan: the view moves in even steps, the zoom stays.
            const xs: number[] = [], ys: number[] = [];
            await touch('touchStart', [{ x: cx, y: cy }]);
            for (let i = 1; i <= 16; i++) {
                await touch('touchMove', [{ x: cx - i * 6, y: cy - i * 2 }]);
                await page.evaluate(() => new Promise(requestAnimationFrame));
                const vb = await viewBox();
                xs.push(vb[0]);
                ys.push(vb[1]);
            }
            await touch('touchEnd', []);
            const steps = xs.slice(1).map((x, i) => x - xs[i]);
            expect(steps.filter(d => d > 0.01).length, `steps ${steps.join(', ')}`).toBeGreaterThanOrEqual(12);
            expect(steps.every(d => d >= -0.01), `steps ${steps.join(', ')}`).toBe(true);
            const moving = steps.filter(d => d > 0.01);
            expect(Math.max(...moving), `steps ${steps.join(', ')}`).toBeLessThan(3 * Math.min(...moving));
            expect(ys[ys.length - 1]).toBeGreaterThan(whole[1]);
            expect((await viewBox())[2]).toBeCloseTo(whole[2], 1);
            await page.waitForTimeout(350);
            await expect(focusDisc(page)).toContainText('Oskar');

            // A long drag far away: the fan stays on the surface (about half of it at the least).
            await touch('touchStart', [{ x: cx, y: cy }]);
            for (let i = 1; i <= 20; i++) await touch('touchMove', [{ x: cx - i * 40, y: cy - i * 40 }]);
            await touch('touchEnd', []);
            await page.evaluate(() => new Promise(requestAnimationFrame));
            const cover = await page.evaluate(() => {
                const chart = document.querySelector('#fan-chart')!.getBoundingClientRect();
                let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
                for (const el of document.querySelectorAll('#fan-chart .fan-svg path')) {
                    const q = el.getBoundingClientRect();
                    if (!q.width && !q.height) continue;
                    l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom);
                }
                const ix = Math.max(0, Math.min(r, chart.right) - Math.max(l, chart.left));
                const iy = Math.max(0, Math.min(b, chart.bottom) - Math.max(t, chart.top));
                return { x: ix / Math.min(r - l, chart.width), y: iy / Math.min(b - t, chart.height) };
            });
            expect(cover.x, JSON.stringify(cover)).toBeGreaterThanOrEqual(0.4);
            expect(cover.y, JSON.stringify(cover)).toBeGreaterThanOrEqual(0.4);

            // ⛶ brings the whole fan back in the middle; a tap on a sector still re-centres.
            await page.waitForTimeout(350);
            await page.locator('#fan-zoom-controls [data-fan-zoom-act="fit"]').click();
            await expect.poll(async () => (await viewBox()).map(n => Math.round(n))).toEqual(whole.map(n => Math.round(n)));
            await settled(page);
            const p = await keyPoint(page, 'a2');
            await touch('touchStart', [p]);
            await touch('touchEnd', []);
            await expect(page.locator('.fan-menu-sheet .bottom-sheet')).toBeVisible();
            await page.locator('#fan-menu-recenter').click();
            await expect(focusDisc(page)).toContainText('Emil');
        });
    });
}

test('fan: a mouse drag moves the whole fan without a zoom, like the family tree (1101)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openImplexFan(page);
    const viewBox = async () => (await page.locator('#fan-chart .fan-svg').getAttribute('viewBox'))!.split(' ').map(Number);
    const box = (await page.locator('#fan-chart').boundingBox())!;
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const whole = await viewBox();
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 60, cy + 20, { steps: 6 });
    await page.mouse.move(cx + 120, cy + 40, { steps: 6 });
    await page.mouse.up();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    const moved = await viewBox();
    expect(moved[0]).toBeLessThan(whole[0] - 20);
    expect(moved[1]).toBeLessThan(whole[1] - 5);
    expect(moved[2]).toBeCloseTo(whole[2], 1);
    // The drag was no tap: no menu, no re-centring.
    await page.waitForTimeout(350);
    await expect(page.locator('.fan-menu')).toHaveCount(0);
    await expect(focusDisc(page)).toContainText('Oskar');
});

for (const [w, h] of [[390, 844], [844, 390], [800, 1100], [1440, 900]]) {
    test(`fan: the original person pill stays clear of the evidence pill, the chip and the toolbar at ${w}×${h} (1031)`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await openImplexFan(page);
        await page.evaluate(() => {
            window.Strom.UI.showEvidenceLevels();
            window.Strom.TreeRenderer.setFocus('kaspar' as never);
        });
        await expect(page.locator('#evidence-pill')).toBeVisible();
        await expect(pill(page)).toBeVisible();
        await expect.poll(() => page.evaluate(() => {
            const rect = (sel: string) => {
                const el = document.querySelector<HTMLElement>(sel);
                if (!el || el.offsetParent === null) return null;
                const r = el.getBoundingClientRect();
                return r.width > 0 ? r : null;
            };
            const p = rect('#fan-origin-pill')!;
            const hits = ['#fan-legend-chip', '#fan-legend', '#fan-zoom-controls', '#evidence-pill', '#live-follow-pill', '#fan-toolbar']
                .filter(sel => {
                    const o = rect(sel);
                    return o && p.left < o.right && p.right > o.left && p.top < o.bottom && p.bottom > o.top;
                });
            return p.right <= window.innerWidth ? hits : ['off screen'];
        })).toEqual([]);
    });
}

test('fan: on a tablet the two-sided toolbar may wrap its colours into a second row; nothing overlaps or is cut in cs, en, de (1101)', async ({ page }) => {
    await openImplexFan(page);
    await page.evaluate(() => {
        window.Strom.UI.showEvidenceLevels();
        window.Strom.TreeRenderer.setFocus('kaspar' as never);
        window.Strom.TreeRenderer.setFanShape('two' as never);
    });
    await expect(pill(page)).toBeVisible();
    const clash = (): Promise<string[]> => page.evaluate(() => {
        const rr = (el: Element) => el.getBoundingClientRect();
        const hit = (a: DOMRect, b: DOMRect) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
        const bar = document.getElementById('fan-toolbar')!;
        const parts = [...bar.children].filter(k => rr(k).width > 0) as HTMLElement[];
        const out: string[] = [];
        for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) if (hit(rr(parts[i]), rr(parts[j]))) out.push(`${parts[i].className} × ${parts[j].className}`);
        for (const p of parts) if (p.scrollWidth > p.clientWidth + 1) out.push(`cut ${p.className}`);
        const others = ['#fan-origin-pill', '#evidence-pill', '#fan-zoom-controls', '#fan-legend', '#fan-legend-chip']
            .map(sel => [sel, document.querySelector(sel)] as const).filter(([, e]) => e && rr(e).width > 0);
        for (const [sel, e] of others) if (hit(rr(bar), rr(e!))) out.push(`toolbar × ${sel}`);
        for (let i = 0; i < others.length; i++) for (let j = i + 1; j < others.length; j++) if (hit(rr(others[i][1]!), rr(others[j][1]!))) out.push(`${others[i][0]} × ${others[j][0]}`);
        if (document.documentElement.scrollWidth > window.innerWidth) out.push('scrollWidth');
        return out;
    });
    for (const w of [800, 641]) {
        await page.setViewportSize({ width: w, height: 1000 });
        for (const lang of ['cs', 'en', 'de']) {
            await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), lang);
            await expect.poll(clash, `${w} ${lang}`).toEqual([]);
        }
    }
});
