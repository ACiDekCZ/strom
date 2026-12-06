import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeMaterial, fakeRead, links, materialFile, openResearch, openResearchMenu, poll, readAccepts, researchGed,
    MATERIAL_FEATURES, BRIDGE, UUID, type FakeBridge,
} from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in Read a document and Portrait from a photo (spec 172 §9, M4): the research
 * going off with the dialog open keeps the input and its pages, the mark first in the footer and "Read" waiting,
 * no state "Research isn't running" before anything was sent; switched on from the mark, "Read" comes back without
 * opening the dialog again. The portrait picker's own "Start research" gives way to the mark under its sentence on
 * the research's photos; switched on, those photos come into the open picker. A fake bridge with invented data.
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9]);
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };

const dialog = (page: Page) => page.locator('#read-document-modal');
const footMark = (page: Page) => dialog(page).locator('.read-footer > .research-live--badge');
const readBtn = (page: Page) => dialog(page).locator('.read-footer [data-act="read"]');

async function readSetup(page: Page): Promise<FakeBridge> {
    const b = await fakeBridge(page, {
        accepts: { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true }, read: readAccepts() },
        features: ['read.now', ...LIVE], read: fakeRead(), live: { idleMinutes: 0, writes: [] },
    });
    await openResearch(page, { media: true });
    await poll(page);
    return b;
}

async function openRead(page: Page): Promise<void> {
    await openResearchMenu(page, { expandMore: true });
    await page.locator('#research-item-read').click();
    await expect(dialog(page)).toBeVisible();
}

async function addPage(page: Page, name: string, count: number): Promise<void> {
    await page.setInputFiles('#read-input', [{ name, mimeType: 'image/jpeg', buffer: JPEG }]);
    await expect(dialog(page).locator('.read-page')).toHaveCount(count);
}

test.describe('Research off: Read a document', () => {
    test.use({ viewport: DESKTOP });

    test('off with pages in: the mark first in the footer, "Read" waits, the pages stay; switched on, "Read" back in place', async ({ page }) => {
        const b = await readSetup(page);
        await openRead(page);
        await addPage(page, 'zapis.jpg', 1);
        await expect(readBtn(page)).toBeEnabled();
        // Running: the mark's slot is there, empty and hidden.
        await expect(footMark(page)).toBeHidden();
        await expect(footMark(page).locator('button')).toHaveCount(0);
        b.down = true;
        await poll(page);
        // No state "Research isn't running" before anything was sent: the input stays with its page.
        const mark = footMark(page).getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'The document can be sent to the research once it runs.');
        await expect(footMark(page)).toHaveClass(/is-foot/);
        expect(await dialog(page).locator('.read-footer').evaluate(f => f.firstElementChild?.classList.contains('research-live--badge'))).toBe(true);
        await expect(dialog(page).locator('.read-error')).toHaveCount(0);
        await expect(dialog(page)).not.toContainText('Research isn’t running right now.');
        await expect(dialog(page)).not.toContainText('The inserted pages stay here');
        await expect(dialog(page).locator('.read-dialog')).toHaveAttribute('data-phase', 'input');
        await expect(dialog(page).locator('.read-page')).toHaveCount(1);
        await expect(readBtn(page)).toBeDisabled();
        // No terminal, no AI agent on the mark itself.
        await expect(footMark(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // Pages can still be put in while it is off.
        await addPage(page, 'rub.jpg', 2);
        await expect(footMark(page).getByRole('button')).toHaveText('Research off·Switch on');
        await expect(readBtn(page)).toBeDisabled();
        // The mark sits left of Close and Read, in one line with them.
        const m = (await footMark(page).boundingBox())!;
        const close = (await dialog(page).locator('.read-footer [data-act="close"]').boundingBox())!;
        expect(m.x + m.width).toBeLessThanOrEqual(close.x);
        expect(Math.abs((m.y + m.height / 2) - (close.y + close.height / 2))).toBeLessThanOrEqual(4);

        await footMark(page).getByRole('button').click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        b.down = false;
        await poll(page);
        // Switched on: "Read" back, the pages kept, the mark's place reserved, the dialog never closed.
        await expect(readBtn(page)).toBeEnabled({ timeout: 15_000 });
        await expect(footMark(page)).toHaveClass(/is-reserved/);
        await expect(dialog(page).locator('.read-page')).toHaveCount(2);
        await expect(dialog(page).locator('.read-error')).toHaveCount(0);
    });

    test('off from the start: the menu item offered, the dialog opens with the mark and takes pages; switched on, "Read" back', async ({ page }) => {
        // The research off before this page asked it (spec 172, question 22): no live status, only what it took last.
        const accepts = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true }, read: readAccepts() };
        const b = await fakeBridge(page, { accepts, features: ['read.now', ...LIVE], read: fakeRead(), live: { idleMinutes: 0, writes: [] } });
        b.down = true;
        await openResearch(page, { media: true });
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts });
        await poll(page);
        await openResearchMenu(page, { expandMore: true });
        const item = page.locator('#research-item-read');
        await expect(item).toBeEnabled();
        await expect(item).not.toHaveClass(/disabled/);
        await item.click();
        await expect(dialog(page)).toBeVisible();
        await expect(dialog(page).locator('.read-dialog')).toHaveAttribute('data-phase', 'input');
        // Not asked in this page yet: the mark as for a research whose switch-on is not known ("How to switch on").
        await expect(footMark(page).getByRole('button')).toHaveText(/^Research off·/);
        await expect(dialog(page).locator('.read-error')).toHaveCount(0);
        await expect(readBtn(page)).toBeDisabled();
        await addPage(page, 'zapis.jpg', 1);
        await expect(readBtn(page)).toBeDisabled();

        // Switched on elsewhere: "Read" comes back in the open dialog, its page kept.
        b.down = false;
        await poll(page);
        await expect(readBtn(page)).toBeEnabled({ timeout: 15_000 });
        await expect(dialog(page).locator('.read-page')).toHaveCount(1);
    });

    test('the research running: no mark in the footer, "Read" ready', async ({ page }) => {
        await readSetup(page);
        await openRead(page);
        await addPage(page, 'zapis.jpg', 1);
        await expect(footMark(page)).toBeHidden();
        await expect(page.locator('.research-live--badge:not([hidden]):not(.is-reserved)')).toHaveCount(0);
        await expect(readBtn(page)).toBeEnabled();
    });
});

test.describe('Research off: Read a document on a phone', () => {
    test.use({ viewport: PHONE });

    test('390: the mark above the stacked buttons, not cut short', async ({ page }) => {
        const b = await readSetup(page);
        await openRead(page);
        await addPage(page, 'zapis.jpg', 1);
        b.down = true;
        await poll(page);
        const mark = footMark(page).getByRole('button');
        await expect(mark).toBeVisible();
        expect(await mark.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        const m = (await mark.boundingBox())!;
        const read = (await readBtn(page).boundingBox())!;
        expect(m.y + m.height).toBeLessThanOrEqual(read.y + 1);
        expect(m.x + m.width).toBeLessThanOrEqual(390);
    });
});

// ---- Portrait from a photo (M4) ----

async function portraitSetup(page: Page): Promise<FakeBridge> {
    const material = fakeMaterial({
        files: [materialFile(1, { persons: ['P0001', 'P0002'], title: 'Svatba' })],
        batches: [], people: { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' },
    });
    const b = await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features: [...MATERIAL_FEATURES, ...LIVE], material, treeGed: researchGed(), live: { idleMinutes: 0, writes: [] },
    });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await poll(page);
    return b;
}

const personId = (page: Page, first: string) => page.evaluate((first) =>
    (Object.values(window.Strom.DataManager.getData().persons) as { id: string; firstName: string }[]).find(p => p.firstName === first)!.id, first);

test.describe('Research off: Portrait from a photo', () => {
    test.use({ viewport: DESKTOP });

    test('the mark under the sentence instead of "Start research"; switched on, the research\'s photo comes into the open picker', async ({ page }) => {
        const b = await portraitSetup(page);
        const josef = await personId(page, 'Josef');
        // The research's list kept in the page first: a bridge stopped before it came would leave no photo to speak of.
        await expect.poll(() => page.evaluate((id) => (window.Strom.UI as unknown as {
            portraitPickerModel(id: string): { shown: unknown[] };
        }).portraitPickerModel(id).shown.length, josef)).toBeGreaterThan(0);
        b.down = true;
        await poll(page);
        await page.evaluate((id) => {
            const ui = window.Strom.UI as unknown as { pushDialog(id: string): void; showEditPersonModal(id: string): void };
            ui.pushDialog('person-modal');
            ui.showEditPersonModal(id);
        }, josef);
        await page.locator('#person-modal #photo-choose-btn').click();
        const pop = page.locator('#portrait-pick');
        await expect(pop).toBeVisible();
        await expect(pop.locator('.portrait-pick-tile')).toHaveCount(0);
        await expect(pop.locator('.portrait-pick-note')).toHaveText('Photos from the research (1) are available while the research runs.');
        // No "Start research" of its own: the one mark under the sentence.
        await expect(pop.locator('[data-pick-act="start"]')).toHaveCount(0);
        await expect(pop.locator('.research-open-mark')).toHaveCount(0);
        const mark = pop.locator('.portrait-pick-note + .portrait-pick-badge > .research-live--badge').getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'Photos from the research are available once the research runs.');
        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        await expect(pop).toBeVisible();
        b.down = false;
        await poll(page);
        // Switched on: the picker stays open and the research's photo is in it; no sentence, no mark.
        await expect(pop.locator('.portrait-pick-tile', { hasText: 'Svatba' })).toHaveCount(1, { timeout: 15_000 });
        await expect(pop).toBeVisible();
        await expect(pop.locator('.portrait-pick-note')).toHaveCount(0);
        await expect(pop.locator('.portrait-pick-badge')).toHaveCount(0);
    });
});
