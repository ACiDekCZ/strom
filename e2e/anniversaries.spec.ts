import { test, expect, Page } from '@playwright/test';
import { openApp, createFirstPerson, seedTree, waitForPersist } from './helpers.js';

/**
 * Anniversaries + "on this day": a person whose birthday is today triggers the
 * once-a-day card (gone after dismiss + reload) and is listed in the panel.
 * The card is on here (`onThisDay: true`); openApp keeps it off elsewhere.
 */
test('on-this-day card shows once and the anniversaries panel lists today\'s birthday', async ({ page }) => {
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const birthDate = `1980-${mm}-${dd}`;  // born today, decades ago

    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Marie', 'Novak', { gender: 'female', birthDate });
    await waitForPersist(page, 'Marie');

    // Trigger the "on this day" check deterministically (normally fired on idle).
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    const card = page.locator('#otd-card');
    await expect(card).toBeVisible();
    await expect(card.locator('#otd-text')).toContainText('Marie');

    // Dismiss it; a second check the same day does nothing (once per day).
    await card.locator('.otd-close').click();
    await expect(card).toBeHidden();
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    await expect(card).toBeHidden();

    // After reload the startup check must not resurface it (localStorage guard).
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await page.waitForTimeout(200);
    await expect(page.locator('#otd-card')).toBeHidden();

    // The anniversaries panel lists today's birthday.
    await page.evaluate(() => window.Strom.UI.showAnniversariesDialog());
    const modal = page.locator('#anniversaries-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.anniversary-row')).toHaveCount(1);
    await expect(modal.locator('.anniversary-row')).toContainText('Marie');
});

test('the on-this-day card belongs to the open tree and goes when switching trees', async ({ page }) => {
    const now = new Date();
    const today = `1950-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Vera', 'Old', { gender: 'female', birthDate: today });
    await waitForPersist(page, 'Vera');
    const first = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId());
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    const card = page.locator('#otd-card');
    await expect(card).toContainText('Vera');

    // Another tree without an anniversary today: the card is not left behind.
    await page.evaluate(() => { window.Strom.DataManager.createNewTree('Other'); });
    await expect(card).toBeHidden();

    // Back in the first tree: already shown today, so it stays away.
    await page.evaluate((id) => window.Strom.UI.switchToTree(id), first);
    await expect(page.locator('.person-card', { hasText: 'Vera' })).toBeVisible();
    await expect(card).toBeHidden();
});

/**
 * 1222: whichever way another tree opens, what stood there for the tree left goes with it: the card, the count in
 * the ⋯ menu, "Undo" of its last change, the offer to add its person's family. Fixed clock, invented data.
 */
test.describe('another tree opened leaves nothing of the one before', () => {
    const UUID = '3f0c9b52-7d1e-4a86-b7c4-52e1a90d6f38';
    const BRIDGE = 'http://127.0.0.1:5993/0123456789abcdef0123456789abcdef';
    const cors = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'ETag, X-Strom-Head' };
    const GED = ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 9 JUN 2026', `1 _STROM_TREE ${UUID}`, '1 _STROM_HEAD 5e2a9d1c7b30', '1 CHAR UTF-8', '1 NOTE Ostružníkovi',
        '0 @P0001@ INDI', '1 NAME Bolemír /Ostružník/', '1 SEX M', '1 BIRT', '2 DATE 1836', '1 REFN P0001', '0 TRLR'].join('\n');

    /** Two trees; Vera's (born on this day) open with the card shown. Returns both ids. */
    async function start(page: Page): Promise<{ first: string; other: string }> {
        await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
        await page.setViewportSize({ width: 1280, height: 800 });
        await openApp(page, { onThisDay: true });
        await seedTree(page, { q1: { firstName: 'Quido', lastName: 'Other' } }, 'Other family');
        const other = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await seedTree(page, { v1: { firstName: 'Vera', lastName: 'Old', gender: 'female', birthDate: '1950-06-15' } }, 'Old family');
        const first = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId() as string);
        await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
        await expect(page.locator('#otd-card')).toContainText('Vera');
        await expect(page.locator('#actions-ann-badge')).toHaveText('1');
        return { first, other };
    }

    test('chosen in the tree switcher: the card, the count, Undo and the family offer go', async ({ page }) => {
        const { first, other } = await start(page);
        await page.evaluate(() => {
            window.Strom.DataManager.createPerson({ firstName: 'Zoe', lastName: 'Old', gender: 'female' });
            window.Strom.UI.showFamilyOffer('v1' as never);
        });
        await expect(page.locator('body > .undo-toast')).toBeVisible();
        await page.locator('.tree-switcher-btn').click();
        await page.locator(`.tree-switcher-item[data-tree-id="${other}"]`).click();
        await expect(page.locator('.person-card', { hasText: 'Quido' })).toBeVisible();
        await expect(page.locator('#otd-card')).toBeHidden();
        await expect(page.locator('body > .undo-toast')).toHaveCount(0);
        await expect(page.locator('.family-offer')).toHaveCount(0);
        await expect(page.locator('#actions-ann-badge')).toHaveText('');
        await expect(page.locator('#actions-menu-dot')).toBeHidden();

        // Back again: Vera's day was already told today; the count is hers again.
        await page.evaluate((id) => window.Strom.UI.switchToTree(id), first);
        await expect(page.locator('.person-card', { hasText: 'Vera' })).toBeVisible();
        await expect(page.locator('#actions-ann-badge')).toHaveText('1');
        await expect(page.locator('#otd-card')).toBeHidden();
    });

    test('a person of another tree opened (the cross-tree badge): the card goes', async ({ page }) => {
        const { other } = await start(page);
        await page.evaluate((id) => window.Strom.UI.switchToTreeAndFocus(id as never, 'q1' as never), other);
        await expect(page.locator('.person-card.focused', { hasText: 'Quido' })).toBeVisible();
        await expect(page.locator('#otd-card')).toBeHidden();
    });

    test('a research opened in the running app, as a new tree and then as the tree it has', async ({ page }) => {
        await page.route(`${BRIDGE}/**`, async (route) => {
            const path = new URL(route.request().url()).pathname;
            if (path.endsWith('/tree.ged')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/plain; charset=utf-8', 'x-strom-head': '5e2a9d1c7b30' }, body: GED });
            if (path.endsWith('/status')) {
                return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' },
                    body: JSON.stringify({ tree: { id: UUID, name: 'Ostružníkovi' }, head: '5e2a9d1c7b30', persons: 1, working: [], waiting: [], queue: [], features: [] }) });
            }
            return route.fulfill({ status: 404, headers: cors, body: '' });
        });
        const { first } = await start(page);
        const card = page.locator('#otd-card');
        const openLive = () => page.evaluate(async (b) => { await window.Strom.UI.runExternalRequest(new URLSearchParams({ live: b })); }, BRIDGE);
        await openLive();
        await expect(page.locator('.person-card', { hasText: 'Bolemír' })).toBeVisible();
        await expect(card).toBeHidden();

        // The research's tree is here now: opening it again switches to it.
        await page.evaluate((id) => window.Strom.UI.switchToTree(id, { follow: false }), first);
        await expect(page.locator('.person-card', { hasText: 'Vera' })).toBeVisible();
        await page.evaluate((id) => {
            localStorage.removeItem(`strom-otd-${id}-2026-06-15`);
            return window.Strom.UI.maybeShowOnThisDay();
        }, first);
        await expect(card).toBeVisible();
        await openLive();
        await expect(page.locator('.person-card', { hasText: 'Bolemír' })).toBeVisible();
        await expect(card).toBeHidden();
    });
});

test('"also from my other visible trees": off by default; on, it names the tree and a click opens it', async ({ page }) => {
    const now = new Date();
    const today = `1950-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Vera', 'Old', { gender: 'female', birthDate: today });
    await waitForPersist(page, 'Vera');
    const first = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId());
    await page.evaluate((id) => window.Strom.TreeManager.renameTree(id, 'Old family'), first);
    // A second tree with nobody born today; its daily check has not run yet.
    await page.evaluate(() => {
        window.Strom.DataManager.createNewTree('New family');
        const id = window.Strom.DataManager.getCurrentTreeId();
        localStorage.removeItem(`strom-otd-${id}-${new Date().toISOString().slice(0, 10)}`);
    });
    const card = page.locator('#otd-card');
    const second = await page.evaluate(() => window.Strom.DataManager.getCurrentTreeId());
    const resetDay = (id: string) => page.evaluate((id) => localStorage.removeItem(`strom-otd-${id}-${new Date().toISOString().slice(0, 10)}`), id);

    // Default: only the open tree — nothing here.
    await resetDay(second);
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    await expect(card).toBeHidden();

    // The setting sits under "On this day" in Settings.
    await page.evaluate(() => window.Strom.UI.showSettingsDialog());
    const toggle = page.locator('#on-this-day-all-trees-toggle');
    await expect(toggle).not.toBeChecked();
    await toggle.check();
    await page.keyboard.press('Escape');

    await resetDay(second);
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    await expect(card).toBeVisible();
    await expect(card).toContainText('Vera');
    await expect(card).toContainText('(tree “Old family”)');

    await card.locator('#otd-text').click();
    await expect.poll(() => page.evaluate(() => window.Strom.DataManager.getCurrentTreeId())).toBe(first);
    await expect(page.locator('.person-card.focused', { hasText: 'Vera' })).toBeVisible();
    await expect(card).toBeHidden();
});

test('phone: the on-this-day card sits above the bottom bar and steps aside for a dialog', async ({ page }) => {
    const now = new Date();
    const today = `1950-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await page.setViewportSize({ width: 390, height: 800 });
    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Vera', 'Old', { gender: 'female', birthDate: today });
    await waitForPersist(page, 'Vera');
    await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
    const card = page.locator('#otd-card');
    await expect(card).toBeVisible();
    const cardBox = (await card.boundingBox())!;
    const barBox = (await page.locator('#bottom-bar').boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(barBox.y);
    // The More tab stays reachable.
    await page.locator('#bb-view-more').click();
    await expect(page.locator('.bottom-sheet-menu')).toBeVisible();
    await page.keyboard.press('Escape');
    // A dialog: the card never covers its buttons.
    await page.evaluate(() => window.Strom.UI.showAnniversariesDialog());
    await expect(page.locator('#anniversaries-modal')).toBeVisible();
    await expect(card).toBeHidden();
});

/** A birth date `days` from today (local calendar), decades ago. */
function birthInDays(days: number, year: number): string {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${year}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('the anniversaries count says it covers the next 7 days, in the menu and atop the panel (T33)', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page, { onThisDay: true });
    // One birthday in 3 days (counted), one in 20 days (listed, not counted).
    await createFirstPerson(page, 'Soon', 'Novak', { gender: 'female', birthDate: birthInDays(3, 1980) });
    await waitForPersist(page, 'Soon');
    await page.evaluate((birthDate) => {
        window.Strom.DataManager.createPerson({ firstName: 'Later', lastName: 'Novak', gender: 'male', birthDate });
        window.Strom.UI.refreshActionMenuBadges();
    }, birthInDays(20, 1970));

    await page.locator('.actions-menu-btn').click();
    const badge = page.locator('#actions-ann-badge');
    await expect(badge).toHaveText('1');
    await expect(badge).toHaveAttribute('title', '1 anniversary in the next 7 days');
    await expect(page.locator('#actions-ann-row')).toHaveAttribute('aria-label', 'Anniversaries: 1 anniversary in the next 7 days');

    await page.locator('#actions-ann-row').click();
    const modal = page.locator('#anniversaries-modal');
    await expect(modal).toBeVisible();
    await expect(modal.locator('.anniversary-row')).toHaveCount(2);
    await expect(modal.locator('#anniversaries-summary'))
        .toHaveText('1 anniversary in the next 7 days · the list covers the next 30 days');
});

test('phone: the More sheet\'s anniversaries row names what its count covers (T33)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Soon', 'Novak', { gender: 'female', birthDate: birthInDays(2, 1980) });
    await waitForPersist(page, 'Soon');
    await page.locator('#bb-view-more').click();
    const row = page.locator('.bottom-sheet-menu .bottom-sheet-item', { hasText: 'Anniversaries' });
    await expect(row).toHaveAttribute('aria-label', 'Anniversaries: 1 anniversary in the next 7 days');
    await expect(row.locator('.tree-switcher-badge')).toHaveAttribute('title', '1 anniversary in the next 7 days');
});

test('the tree overview writes an anniversary day first in English ("15 May")', async ({ page }) => {
    const now = new Date();
    const birthDate = `1950-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    await openApp(page, { onThisDay: true });
    await createFirstPerson(page, 'Vera', 'Old', { gender: 'female', birthDate });
    await waitForPersist(page, 'Vera');
    await page.evaluate(() => window.Strom.UI.showTreeOverview(window.Strom.DataManager.getCurrentTreeId(), { section: 'highlights' }));
    const date = page.locator('#tree-overview-modal .tov-anni-date').first();
    const month = now.toLocaleDateString('en-GB', { month: 'long' });
    await expect(date).toHaveText(`${now.getDate()} ${month}`);
});

/**
 * T51: the menu's dot goes out once the anniversaries were opened, stays out
 * after a reload, and is lit again when their list changes or on another day.
 * The number on the Anniversaries row stays. Fixed clock, mid-afternoon.
 */
test('the anniversaries dot goes out once opened; back on a changed list or the next day (T51)', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 5, 15, 14, 30));
    await page.setViewportSize({ width: 1280, height: 800 });
    await openApp(page);
    await createFirstPerson(page, 'Soon', 'Novak', { gender: 'female', birthDate: '1980-06-17' });
    await waitForPersist(page, 'Soon');
    const dot = page.locator('#actions-menu-dot');
    await expect(dot).toBeVisible();

    const openFromMenu = async () => {
        await page.locator('.actions-menu-btn').click();
        await page.locator('#actions-ann-row').click();
        await expect(page.locator('#anniversaries-modal')).toBeVisible();
        await page.locator('#anniversaries-modal .close-btn').click();
        await expect(page.locator('#anniversaries-modal')).toBeHidden();
    };
    await openFromMenu();
    await expect(dot).toBeHidden();
    // The count on the Anniversaries row stays.
    await page.locator('.actions-menu-btn').click();
    await expect(page.locator('#actions-ann-badge')).toHaveText('1');
    await page.keyboard.press('Escape');

    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await expect(page.locator('#actions-ann-badge')).toHaveText('1');
    await expect(dot).toBeHidden();

    // Another anniversary in the next days: a different list, the dot again.
    await page.evaluate(() => {
        window.Strom.DataManager.createPerson({ firstName: 'Also', lastName: 'Novak', gender: 'male', birthDate: '1975-06-19' });
        window.Strom.UI.refreshActionMenuBadges();
    });
    await expect(dot).toBeVisible();
    await openFromMenu();
    await expect(dot).toBeHidden();

    // The next day: the same anniversaries, the dot again.
    await page.clock.setFixedTime(new Date(2026, 5, 16, 9, 15));
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await expect(page.locator('#actions-ann-badge')).toHaveText('2');
    await expect(dot).toBeVisible();
});

test('phone: opening the anniversaries from the More sheet puts out the More tab\'s dot (T51)', async ({ page }) => {
    await page.clock.setFixedTime(new Date(2026, 5, 15, 14, 30));
    await page.setViewportSize({ width: 390, height: 800 });
    await openApp(page);
    await createFirstPerson(page, 'Soon', 'Novak', { gender: 'female', birthDate: '1980-06-17' });
    await waitForPersist(page, 'Soon');
    const moreDot = page.locator('#bottom-bar-more-dot');
    await expect(moreDot).toBeVisible();
    await page.locator('#bb-view-more').click();
    const row = page.locator('.bottom-sheet-menu .bottom-sheet-item', { hasText: 'Anniversaries' });
    await expect(row.locator('.tree-switcher-badge')).toHaveText('1');
    await row.click();
    await expect(page.locator('#anniversaries-modal')).toBeVisible();
    await page.locator('#anniversaries-modal .close-btn').click();
    await expect(moreDot).toBeHidden();
});

/**
 * T54 G11: the card has the undo pill's look and place, bottom centre at
 * every width (beside the side bar of a phone held sideways, the phone's
 * width less its gutters on a phone), and rises above the family offer and
 * the undo pill while they stand there, back at its place after.
 */
for (const vp of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'tablet', width: 1024, height: 768 },
    { name: 'phone held sideways', width: 844, height: 390 },
    { name: 'phone', width: 390, height: 844 },
]) {
    test(`${vp.name}: the on-this-day card has the undo pill's look, at its place bottom centre, and rises above it (T54 G11)`, async ({ page }) => {
        await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await openApp(page, { onThisDay: true });
        await createFirstPerson(page, 'Dobromil', 'Hrachovec', { gender: 'male', birthDate: '1950-06-15' });
        await waitForPersist(page, 'Dobromil');
        await page.evaluate(() => window.Strom.UI.dismissUndoToast());
        await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
        const card = page.locator('#otd-card');
        await expect(card).toBeVisible();
        await expect(card).toContainText('Dobromil');
        // The family offer after the first person stands at that place too: the card above it, down once it goes.
        const offer = page.locator('.family-offer.show .family-offer-pill');
        await expect(offer).toBeVisible();
        await expect.poll(async () => {
            const c = (await card.boundingBox())!;
            const o = (await offer.boundingBox())!;
            return c.y + c.height <= o.y;
        }).toBe(true);
        await page.locator('.family-offer-close').click();
        await expect(page.locator('.family-offer')).toHaveCount(0);
        await expect.poll(() => card.evaluate((el) => el.style.bottom)).toBe('');

        const box = (await card.boundingBox())!;
        const room = await page.evaluate(() => {
            const side = document.getElementById('bottom-bar');
            const r = side?.getBoundingClientRect();
            // A bar standing on the left (a phone held sideways) narrows the room; one along the bottom does not.
            return r && r.height > r.width ? { left: r.right, bar: 0 } : { left: 0, bar: r && r.width > 0 ? window.innerHeight - r.top : 0 };
        });
        if (vp.name === 'phone') {
            expect(box.x).toBeGreaterThanOrEqual(12 - 0.5);
            expect(box.x + box.width).toBeLessThanOrEqual(vp.width - 12 + 0.5);
        } else {
            const mid = room.left + (vp.width - room.left) / 2;
            expect(Math.abs(box.x + box.width / 2 - mid)).toBeLessThanOrEqual(1);
        }
        expect(box.y + box.height).toBeLessThanOrEqual(vp.height - room.bar - 11);
        // Clear of the tree legend in the bottom-left corner.
        const legend = page.locator('.tree-legend');
        if (await legend.isVisible()) {
            const l = (await legend.boundingBox())!;
            expect(l.x + l.width <= box.x || box.y + box.height <= l.y || l.y + l.height <= box.y).toBe(true);
        }

        const look = (sel: string) => page.locator(sel).evaluate((el) => {
            const c = getComputedStyle(el);
            return { bg: c.backgroundColor, border: `${c.borderTopWidth} ${c.borderTopStyle} ${c.borderTopColor}`, shadow: c.boxShadow, size: c.fontSize };
        });
        const cardLook = await look('#otd-card');
        await page.evaluate(() => window.Strom.UI.showUndoToast('editing Dobromil Hrachovec'));
        const pill = page.locator('body > .undo-toast.show');
        await expect(pill).toBeVisible();
        expect(await look('body > .undo-toast.show')).toEqual(cardLook);
        // The pill takes the card's place; the card stands above it, the two never overlap.
        // (the pill slides in from below: measured once it rests)
        await expect.poll(async () => {
            const r = (await pill.boundingBox())!;
            return Math.abs(r.y + r.height - (box.y + box.height)) <= 1;
        }).toBe(true);
        const p = (await pill.boundingBox())!;
        await expect(card).toBeVisible();
        await expect.poll(async () => {
            const c = (await card.boundingBox())!;
            return c.y + c.height <= p.y;
        }).toBe(true);
        await page.evaluate(() => window.Strom.UI.dismissUndoToast());
        await expect.poll(async () => Math.round((await card.boundingBox())!.y)).toBe(Math.round(box.y));
    });
}

/** Spec 078: whose anniversaries show. Fixed clock (15 June 2026), invented data. */
test.describe('only relatives of the default person and their partners', () => {
    const DAY = '1950-06-15';
    const setDefault = (page: Page, id: string | undefined) => page.evaluate((id) => {
        window.Strom.DataManager.setDefaultPerson(id as never);
        window.Strom.UI.updateTreeSwitcher();
    }, id);

    /** Otto (default, no anniversary near) with wife Ida; Rut is nobody's relative, born on this day. */
    async function start(page: Page): Promise<void> {
        await page.clock.setFixedTime(new Date('2026-06-15T10:00:00Z'));
        await openApp(page, { onThisDay: true });
        await seedTree(page, {
            o1: { firstName: 'Otto', lastName: 'Old', birthDate: '1950-01-10', partners: ['i1'] },
            i1: { firstName: 'Ida', lastName: 'Old', gender: 'female', birthDate: '1952-01-12' },
            r1: { firstName: 'Rut', lastName: 'Far', gender: 'female', birthDate: DAY },
        }, 'Old family');
        await setDefault(page, 'o1');
    }

    test('off as before; on: the count, the card and the list without the distant ones, the list says how many and leads to the option', async ({ page }) => {
        await start(page);
        const badge = page.locator('#actions-ann-badge');
        await expect(badge).toHaveText('1');
        await page.evaluate(() => window.Strom.UI.maybeShowOnThisDay());
        await expect(page.locator('#otd-card')).toContainText('Rut');

        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const toggle = page.locator('#anniversaries-relatives-toggle');
        await expect(toggle).not.toBeChecked();
        await expect(page.locator('#anniversaries-relatives-why')).toBeHidden();
        await toggle.check();
        await expect(badge).toHaveText('');
        await expect(page.locator('#otd-card')).toBeHidden();
        await page.keyboard.press('Escape');

        await page.evaluate(() => window.Strom.UI.showAnniversariesDialog());
        const empty = page.locator('#anniversaries-modal .anniversaries-empty');
        await expect(page.locator('#anniversaries-modal .anniversary-row')).toHaveCount(0);
        await expect(empty).toContainText('1 anniversary of more distant people is hidden.');
        await empty.getByRole('button', { name: 'Open Settings' }).click();
        await expect(page.locator('#anniversaries-modal')).toBeHidden();
        await expect(toggle).toBeInViewport();
        await expect(toggle).toBeFocused();
        await toggle.uncheck();
        await expect(badge).toHaveText('1');
        await page.keyboard.press('Escape');
        await page.evaluate(() => window.Strom.UI.showAnniversariesDialog());
        await expect(page.locator('#anniversaries-modal .anniversary-row')).toContainText(['Rut']);
    });

    test('without a default person, or with one no longer in the tree, nothing is hidden and Settings says why', async ({ page }) => {
        await start(page);
        await page.evaluate(() => window.Strom.UI.toggleAnniversariesRelatives(true));
        await expect(page.locator('#actions-ann-badge')).toHaveText('');
        await setDefault(page, undefined);
        await expect(page.locator('#actions-ann-badge')).toHaveText('1');
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        const why = page.locator('#anniversaries-relatives-why');
        await expect(why).toContainText('no specific default person');
        await page.keyboard.press('Escape');
        await setDefault(page, 'gone');
        await expect(page.locator('#actions-ann-badge')).toHaveText('1');
        await page.evaluate(() => window.Strom.UI.showSettingsDialog());
        await expect(why).toContainText('is not in this tree');
    });

    test('the default person chosen in its dialog: the count follows at once', async ({ page }) => {
        await start(page);
        await page.evaluate(() => window.Strom.UI.toggleAnniversariesRelatives(true));
        await expect(page.locator('#actions-ann-badge')).toHaveText('');
        await page.evaluate(() => window.Strom.UI.showDefaultPersonDialog(window.Strom.DataManager.getCurrentTreeId() as never));
        await page.locator('#default-person-first').check();
        await page.locator('#default-person-modal .buttons .primary').click();
        await expect(page.locator('#actions-ann-badge')).toHaveText('1');
    });
});
