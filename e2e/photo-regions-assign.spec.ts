import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, seedSetting, seedTree } from './helpers.js';
import {
    fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, BRIDGE, UUID, FakeBridge,
} from './research-bridge.js';

/**
 * Who is in a frame (spec 188 §3) and a portrait from a frame (§6): a drawn
 * frame asks in a bubble by it (a sheet on a phone, kept above the keyboard);
 * Esc leaves an unknown person, Enter on the selected frame asks again; a
 * person picked on a tree's photo gets the frame and, not being at the photo
 * yet, the photo — one undo step with its toast; a person with a frame
 * elsewhere offers Move the frame here (one step); a person's frame offers
 * Use as portrait…, the crop editor starting from the frame. A research's
 * photo (the fake bridge): the whole list with its base goes to
 * `POST /material/regions`, the research assigns the photo (`assigned`); a
 * list changed meanwhile (409) is written once more on the research's list.
 * Invented data (Prouzal, Kvitelka, Bělokamen).
 *
 * PR_SNAPS=<folder>: the layout check's shots (de, 1440 / 1024 / 390 / 844,
 * light and dark): the bubble or sheet overflows nothing, the long name is
 * cut with … and whole in its title.
 */

const DESKTOP = { width: 1440, height: 900 };
const LONG = 'Bohumila Kvitelková-Prouzalová';

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const panel = (page: Page) => page.locator('#image-viewer-panel');
const markAct = (page: Page) => panel(page).locator('[data-action="markRegions"]');
const picker = (page: Page) => page.locator('.pr-pick-overlay .mdlg--pick');
const pickRow = (page: Page, name: string) => picker(page).locator('.mdlg-pick', { has: page.locator('.nm', { hasText: name }) });

async function tree(page: Page, opts: { lang?: string; theme?: 'dark' } = {}): Promise<void> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    await openApp(page);
    await seedTree(page, {
        b1: { firstName: 'Bohumil', lastName: 'Prouzal', birthPlace: 'Bělokamen', birthDate: '1898', deathDate: '1962', partners: ['b2'] },
        b2: { firstName: 'Marie', lastName: 'Prouzalová', gender: 'female', birthDate: '1902' },
        b4: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová', gender: 'female', parents: ['b1', 'b2'], birthDate: '1926' },
    }, 'Prouzal', 'b4');
    if (opts.theme) await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), opts.theme);
}

/** A drawn 1200 × 800 photo of the tree (Bohumil's), with Bohumil's frame when `frame`. */
async function photo(page: Page, frame = false): Promise<string> {
    return page.evaluate((frame) => {
        const c = document.createElement('canvas');
        c.width = 1200; c.height = 800;
        const g = c.getContext('2d')!;
        g.fillStyle = '#b9b2a4'; g.fillRect(0, 0, 1200, 800);
        g.fillStyle = '#3e3a33';
        for (const x of [0.3, 0.5, 0.7]) { g.beginPath(); g.arc(x * 1200, 400, 40, 0, 7); g.fill(); }
        const dm = window.Strom.DataManager;
        const att = dm.addAttachment('b1' as never, { name: 'rodina-1931.jpg', mimeType: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8), sizeBytes: 60000 } as never)!;
        if (frame) {
            dm.setMediaRegions(att.id, [{ id: 'r1', x: 0.25, y: 0.42, w: 0.1, h: 0.16, kind: 'person', personId: 'b1', by: 'user', state: 'confirmed' }] as never);
        }
        return att.id as string;
    }, frame);
}

async function view(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
    await expect(viewer(page)).toHaveClass(/active/);
    await expect(page.locator('#attachment-overlay-img')).toBeVisible();
}

async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
    const r = await page.locator('#attachment-overlay-img').boundingBox();
    return { x: r!.x + fx * r!.width, y: r!.y + fy * r!.height };
}

type Frame = { id: string; x: number; y: number; w: number; h: number; kind: string; personId?: string; state: string };
const stored = (page: Page, id: string) => page.evaluate((id) => window.Strom.DataManager.getMedia(id)?.regions ?? [], id) as Promise<Frame[]>;
const placesOf = (page: Page, id: string) => page.evaluate((id) =>
    (window.Strom.DataManager.getMedia(id)?.places ?? []).map(p => ('personId' in p ? p.personId : '')), id) as Promise<string[]>;

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
}

/**
 * A finger drawing on the stage: the pointer events of a touch (pointerType "touch"), dispatched in the page. A drag through
 * the browser's own touch pipeline (CDP touch events, as in photo-regions-touch) makes Chromium on Linux CI drop the next
 * tap on the sheet that the drawing opens, so the taps that follow here stay Playwright's real ones.
 */
async function fingerDraw(page: Page, a: { x: number; y: number }, b: { x: number; y: number }): Promise<void> {
    await page.evaluate(({ a, b }) => {
        const target = document.elementFromPoint(a.x, a.y)!;
        const send = (type: string, x: number, y: number, buttons: number) => target.dispatchEvent(new PointerEvent(type, {
            bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType: 'touch', isPrimary: true,
            button: type === 'pointermove' ? -1 : 0, buttons, clientX: x, clientY: y,
        }));
        send('pointerdown', a.x, a.y, 1);
        for (let i = 1; i <= 8; i++) send('pointermove', a.x + (b.x - a.x) * i / 8, a.y + (b.y - a.y) * i / 8, 1);
        send('pointerup', b.x, b.y, 0);
    }, { a, b });
}

test.describe('Who is in a frame, a tree photo', () => {
    test.use({ viewport: DESKTOP });

    test('a drawn frame asks by it; Esc leaves it unknown; Enter asks again; a person picked gets the frame and the photo as one undo step', async ({ page }) => {
        await tree(page);
        const id = await photo(page);
        await view(page);
        await markAct(page).click();
        await drag(page, await at(page, 0.45, 0.4), await at(page, 0.55, 0.6));
        await expect(picker(page)).toBeVisible();
        await expect(picker(page).locator('.mdlg-title')).toHaveText('Who is in the frame?');
        // Beside the frame, inside the stage.
        const frame = (await layer(page).locator('.pr-frame.is-sel').boundingBox())!;
        const box = (await picker(page).boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(frame.x + frame.width);
        expect(box.y + box.height).toBeLessThanOrEqual(DESKTOP.height);
        // Suggested: Bohumil (at the photo, no frame), with his years and tag.
        await expect(picker(page).locator('.mdlg-pick-sub').first()).toHaveText('Suggested');
        await expect(pickRow(page, 'Bohumil Prouzal')).toContainText('1898–1962');
        await expect(pickRow(page, 'Bohumil Prouzal').locator('.tag')).toHaveText('no frame');
        await page.keyboard.press('Escape');
        await expect(picker(page)).toHaveCount(0);
        expect((await stored(page, id))[0].personId).toBeUndefined();

        // Enter on the selected frame asks again; a search finds Bohumila.
        await page.keyboard.press('Enter');
        await expect(picker(page)).toBeVisible();
        await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
        await expect(pickRow(page, LONG)).toBeVisible();
        await expect(pickRow(page, LONG)).toHaveAttribute('title', LONG);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(picker(page)).toHaveCount(0);
        await expect.poll(async () => (await stored(page, id))[0].personId).toBe('b4');
        expect(await placesOf(page, id)).toEqual(['b1', 'b4']);
        const toast = page.locator('.undo-toast-over-viewer, .toast').filter({ hasText: `Photo assigned: ${LONG}` }).first();
        await expect(toast).toBeVisible();
        // One undo step: the frame unknown again and the photo not at her.
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(async () => (await stored(page, id))[0].personId).toBeUndefined();
        expect(await stored(page, id)).toHaveLength(1);
        expect(await placesOf(page, id)).toEqual(['b1']);
    });

    test('a person with a frame elsewhere: Move the frame here, one step; Back to the list', async ({ page }) => {
        await tree(page);
        const id = await photo(page, true);
        await view(page);
        await markAct(page).click();
        await drag(page, await at(page, 0.62, 0.4), await at(page, 0.78, 0.62));
        await expect(picker(page)).toBeVisible();
        await picker(page).locator('.mdlg-attach-search').fill('Bohumil Prouzal');
        await expect(pickRow(page, 'Bohumil Prouzal').locator('.tag')).toHaveText('has a frame');
        await pickRow(page, 'Bohumil Prouzal').click();
        const move = picker(page).locator('.mdlg-pick-move');
        await expect(move).toContainText('Bohumil Prouzal already has a frame in this photo.');
        // His old frame lit meanwhile.
        await expect(layer(page).locator('.pr-frame.is-hot')).toHaveCount(1);
        await move.getByRole('button', { name: 'Back to the list' }).click();
        await expect(picker(page).locator('.mdlg-pick-list')).toBeVisible();
        await pickRow(page, 'Bohumil Prouzal').click();
        await move.getByRole('button', { name: 'Move the frame here' }).click();
        await expect(picker(page)).toHaveCount(0);
        await expect.poll(async () => (await stored(page, id)).map(r => [r.id === 'r1', r.personId ?? null])).toEqual([[false, 'b1']]);
        expect(await placesOf(page, id)).toEqual(['b1']);
        await page.evaluate(() => window.Strom.DataManager.undo());
        await expect.poll(async () => (await stored(page, id)).map(r => [r.id === 'r1', r.personId ?? null])).toEqual([[true, 'b1'], [false, null]]);
    });

    test('a person’s frame while viewing: its menu with the years, Use as portrait… starts the crop from the frame', async ({ page }) => {
        await tree(page);
        await photo(page, true);
        await view(page);
        const head = await at(page, 0.3, 0.5);
        await page.mouse.click(head.x, head.y);
        const menu = page.locator('#pr-region-menu');
        await expect(menu).toBeVisible();
        await expect(menu.locator('.materials-item-menu-head')).toContainText('Bohumil Prouzal');
        await expect(menu.locator('.materials-item-menu-head small')).toHaveText('1898–1962');
        await expect(menu.locator('[role="menuitem"]')).toHaveText(['Go to the person', 'Use as portrait…', 'Change person or house…', 'Delete frame']);
        await menu.locator('[data-action="portrait"]').click();
        await expect(viewer(page)).not.toHaveClass(/active/);
        const editor = page.locator('.pe-overlay');
        await expect(editor).toBeVisible();
        await editor.getByRole('button', { name: 'Done' }).click();
        await expect(editor).toHaveCount(0);
        // The crop is a square around the frame's head (spec 188 §6 regionPortraitCrop), not the editor's own start.
        const region = await page.evaluate(() => window.Strom.DataManager.getPerson('b1' as never)?.photoSource?.region ?? null);
        expect(region).not.toBeNull();
        expect(region!.x + region!.w / 2).toBeCloseTo(0.3, 1);
        expect(region!.y + region!.h / 2).toBeCloseTo(0.5, 1);
        expect(region!.w).toBeLessThan(0.4);
    });

    test('Use as portrait… shows the other people’s confirmed frames dashed with their names, not a proposal (§6)', async ({ page }) => {
        await tree(page);
        const id = await photo(page, true);
        await page.evaluate((id) => {
            const dm = window.Strom.DataManager;
            dm.setMediaRegions(id as never, [...(dm.getMedia(id as never)?.regions ?? []),
                { id: 'r2', x: 0.37, y: 0.42, w: 0.08, h: 0.16, kind: 'person', personId: 'b4', by: 'user', state: 'confirmed' },
                { id: 'r3', x: 0.65, y: 0.42, w: 0.1, h: 0.16, kind: 'person', personId: 'b2', by: 'agent', state: 'proposal' }] as never);
        }, id);
        await view(page);
        const head = await at(page, 0.3, 0.5);
        await page.mouse.click(head.x, head.y);
        await page.locator('#pr-region-menu [data-action="portrait"]').click();
        const editor = page.locator('.pe-overlay');
        await expect(editor).toBeVisible();
        const others = editor.locator('.pe-other-frame:not([hidden])');
        await expect(others).toHaveCount(1);
        // The proposal has none at all, shown or not.
        await expect(editor.locator('.pe-other-frame')).toHaveCount(1);
        await expect(others.locator('.pe-other-label')).toHaveText('Bohumila Kvitelková-Prouzalová');
        await expect(others).toHaveCSS('border-top-style', 'dashed');
        // Beside Bohumil's crop on the right, as on the photo (Bohumila stands right of him; the proposal further off).
        const frameBox = (await editor.locator('.pe-frame').boundingBox())!;
        const otherBox = (await others.boundingBox())!;
        expect(otherBox.x).toBeGreaterThan(frameBox.x + frameBox.width / 2);
        await editor.locator('.pe-close').click();
        await expect(editor).toHaveCount(0);
    });
});

test.describe('Who is in a frame, a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the sheet asks at the bottom and keeps above the keyboard; a tap picks', async ({ page }) => {
        await tree(page);
        const id = await photo(page);
        await view(page);
        // A keyboard is faked through the visual viewport (headless Chromium has none).
        await page.evaluate(() => {
            const vv = Object.assign(new EventTarget(), { width: innerWidth, height: innerHeight, offsetTop: 0, offsetLeft: 0, pageTop: 0, pageLeft: 0, scale: 1 });
            Object.defineProperty(window, 'visualViewport', { value: vv, configurable: true });
            (window as unknown as { fakeVV: typeof vv }).fakeVV = vv;
        });
        await panel(page).locator('.mv-more').tap();
        await markAct(page).tap();
        await fingerDraw(page, await at(page, 0.3, 0.3), await at(page, 0.7, 0.7));
        await expect(picker(page)).toBeVisible();
        const overlay = page.locator('.pr-pick-overlay');
        await expect(overlay).not.toHaveClass(/is-bubble/);
        let box = (await picker(page).boundingBox())!;
        expect(box.y + box.height).toBeCloseTo(844, 0);
        expect(box.width).toBeCloseTo(390, 0);
        await page.evaluate(() => {
            const vv = (window as unknown as { fakeVV: { height: number } & EventTarget }).fakeVV;
            vv.height = 500;
            vv.dispatchEvent(new Event('resize'));
        });
        await expect(overlay).toHaveClass(/kb-fit/);
        box = (await picker(page).boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(501);
        const field = (await picker(page).locator('.mdlg-attach-search').boundingBox())!;
        expect(field.y).toBeGreaterThanOrEqual(0);
        const row = pickRow(page, 'Bohumil Prouzal');
        expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await row.tap();
        await expect(picker(page)).toHaveCount(0);
        await expect.poll(async () => (await stored(page, id))[0]?.personId).toBe('b1');
    });
});

/** A research's photo (the fake bridge): the frames go to the research, which assigns the photo. */
test.describe('Who is in a frame, a research photo', () => {
    test.use({ viewport: DESKTOP });

    async function research(page: Page): Promise<FakeBridge> {
        const material = fakeMaterial({
            files: [materialFile(1, { title: 'Rodina 1931', kind: 'photo', persons: ['P0001'] })],
            people: { P0001: 'Josef Fíšek', P0004: LONG },
        });
        const accepts = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true, tasks: 'open' } };
        const ged = researchGed(undefined, ['0 @P0004@ INDI', '1 NAME Bohumila /Kvitelková-Prouzalová/', '1 SEX F', '1 REFN P0004', '2 TYPE strom-research']);
        const bridge = await fakeBridge(page, { accepts, features: [...MATERIAL_FEATURES, 'material.regions'], material, treeGed: ged });
        await openResearch(page, { media: true, ged });
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts });
        await poll(page);
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
        await expect(viewer(page)).toHaveClass(/active/);
        await expect(markAct(page)).not.toHaveAttribute('aria-disabled', 'true');
        return bridge;
    }

    test('the whole list with its base; the research assigns the photo; a list changed meanwhile is written once more on it', async ({ page }) => {
        const bridge = await research(page);
        const m = bridge.material!;
        await markAct(page).click();
        await drag(page, await at(page, 0.2, 0.2), await at(page, 0.45, 0.6));
        // The drawn frame (an unknown person) is written at once, on no version yet.
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(1);
        expect(m.regionWrites![0]).toMatchObject({ id: 'I0001', base: '' });
        expect((m.regionWrites![0].regions as unknown[]).length).toBe(1);
        await expect.poll(() => m.files[0].regionsVersion ?? '').not.toBe('');
        const v1 = m.files[0].regionsVersion;
        await expect(picker(page)).toBeVisible();
        await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
        await pickRow(page, LONG).click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(2);
        const second = m.regionWrites![1];
        expect(second.base).toBe(v1);
        expect(second.regions).toEqual([expect.objectContaining({ kind: 'person', personId: 'P0004', state: 'confirmed' })]);
        expect(m.files[0].persons).toEqual(['P0001', 'P0004']);
        await expect(page.locator('.undo-toast-over-viewer, .toast').filter({ hasText: `Photo assigned: ${LONG}` }).first()).toBeVisible();

        // The research's agent proposes a frame meanwhile: 409, the action applied on its list and sent once more.
        await expect.poll(() => m.files[0].regionsVersion).not.toBe(v1);
        const v2 = m.files[0].regionsVersion;
        m.regionsChangeOnce = { id: 'I0001', regions: [{ id: 'ragent1', x: 0.6, y: 0.2, w: 0.1, h: 0.15, kind: 'person', by: 'agent', state: 'proposal' }] };
        await page.keyboard.press('Escape');
        await drag(page, await at(page, 0.75, 0.6), await at(page, 0.95, 0.9));
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(4);
        // The first on the version the app read (refused), the second on the research's version it was told.
        expect(m.regionWrites![2].base).toBe(v2);
        const retry = m.regionWrites![3];
        expect(retry.base).not.toBe(v2);
        expect(retry.base).not.toBe('');
        expect((retry.regions as Array<{ id: string }>).map(r => r.id)).toContain('ragent1');
        expect((retry.regions as unknown[]).length).toBe(3);
        await expect.poll(() => m.files[0].regions?.length ?? 0).toBe(3);
    });

    /** A frame drawn (written at once as an unknown person) and its bubble open. */
    async function drawn(page: Page, m: NonNullable<FakeBridge['material']>): Promise<void> {
        await markAct(page).click();
        await drag(page, await at(page, 0.2, 0.2), await at(page, 0.45, 0.6));
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(1);
        await expect.poll(() => m.files[0].regionsVersion ?? '').not.toBe('');
        await expect(picker(page)).toBeVisible();
    }
    const label = (page: Page) => layer(page).locator('.pr-label');

    test('who is in the frame is on it at once, "saving…" while the research writes; an answer later than the app waits is no error (1216)', async ({ page }) => {
        const bridge = await research(page);
        const m = bridge.material!;
        // The app waits 1.5 s here (30 s in use); the research writes at once and answers after 4 s.
        await page.evaluate(() => { (globalThis as { __STROM_MATERIAL_TIMEOUT_MS?: number }).__STROM_MATERIAL_TIMEOUT_MS = 1500; });
        await drawn(page, m);
        m.regionsReplyDelayMs = 4000;
        const asksBefore = m.asks.length;
        await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
        await pickRow(page, LONG).click();
        // At once: the name on the frame, quietly "saving…" by it and in the panel.
        await expect(label(page).filter({ hasText: 'Bohumila' })).toHaveClass(/is-saving/);
        await expect(label(page).locator('.pr-note')).toHaveText('saving…');
        await expect(panel(page).locator('.mv-op-saving')).toHaveText('saving…');
        await expect(panel(page).locator('.mv-op-name', { hasText: LONG })).toBeVisible();
        // No answer in time: the research's list says it is written — done, nothing sent twice, no error.
        await expect(label(page).locator('.pr-note')).toHaveCount(0, { timeout: 10_000 });
        await expect(label(page).filter({ hasText: 'Bohumila' })).toBeVisible();
        await expect(panel(page).locator('.mv-op-name', { hasText: LONG })).toBeVisible();
        await expect(panel(page).locator('.mv-op-saving, .mv-op-failed')).toHaveCount(0);
        expect(m.asks.length).toBeGreaterThan(asksBefore);
        expect(m.regionWrites).toHaveLength(2);
        await expect(page.locator('.toast, .undo-toast-over-viewer').filter({ hasText: 'The change failed' })).toHaveCount(0);
        expect(m.files[0].regions).toEqual([expect.objectContaining({ personId: 'P0004', state: 'confirmed' })]);
    });

    test('a write the research refuses takes the name back, "Not saved · Try again"; Try again writes it (1216)', async ({ page }) => {
        const bridge = await research(page);
        const m = bridge.material!;
        await drawn(page, m);
        m.readonly = true;
        await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
        await pickRow(page, LONG).click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(2);
        // Refused: the frame is an unknown person again, the failure by it and in the panel with Try again.
        const failed = label(page).filter({ has: page.locator('.pr-note.is-failed') });
        await expect(failed).toHaveCount(1);
        await expect(failed).not.toContainText('Bohumila');
        await expect(failed.locator('.pr-note')).toHaveText('Not saved');
        const line = panel(page).locator('.mv-op-failed');
        await expect(line).toContainText(`${LONG} · Not saved · Try again`);
        await expect(panel(page).locator('.mv-op-name', { hasText: LONG })).toHaveCount(0);
        expect(m.files[0].regions).toEqual([expect.not.objectContaining({ personId: 'P0004' })]);
        // Try again: the same write, now taken.
        m.readonly = false;
        await line.locator('.mv-op-retry').click();
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(3);
        await expect(panel(page).locator('.mv-op-failed')).toHaveCount(0);
        await expect(panel(page).locator('.mv-op-name', { hasText: LONG })).toBeVisible();
        await expect(label(page).locator('.pr-note')).toHaveCount(0);
        expect(m.files[0].regions).toEqual([expect.objectContaining({ personId: 'P0004', state: 'confirmed' })]);
    });

    test('out of marking, a click on the refused frame\'s label tries again (1216)', async ({ page }) => {
        const bridge = await research(page);
        const m = bridge.material!;
        await drawn(page, m);
        m.readonly = true;
        await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
        await pickRow(page, LONG).click();
        await expect(panel(page).locator('.mv-op-failed')).toBeVisible();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
        const note = label(page).locator('.pr-note.is-failed');
        await expect(note).toHaveText('Not saved · Try again');
        m.readonly = false;
        // The labels take no pointer events (the viewer hit-tests them): a click where it is.
        const box = (await note.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await expect.poll(() => m.regionWrites?.length ?? 0).toBe(3);
        await expect(panel(page).locator('.mv-op-failed')).toHaveCount(0);
        await expect(panel(page).locator('.mv-op-name', { hasText: LONG })).toBeVisible();
    });
});

/** The layout check (role app): the bubble and the sheet overflow nothing; shots for the package. */
test.describe('Who is in a frame, layout (de)', () => {
    const dir = process.env.PR_SNAPS;
    test.skip(!dir, 'PR_SNAPS not set');
    const sizes: Array<{ w: number; h: number; name: string; touch?: boolean }> = [
        { w: 1440, h: 900, name: '1440' }, { w: 1024, h: 768, name: '1024' },
        { w: 390, h: 844, name: '390', touch: true }, { w: 844, h: 390, name: '844', touch: true },
    ];
    for (const size of sizes) {
        for (const theme of ['light', 'dark'] as const) {
            test(`${size.name} ${theme}`, async ({ browser }) => {
                const ctx = await browser.newContext({ viewport: { width: size.w, height: size.h }, hasTouch: !!size.touch, isMobile: !!size.touch && size.w < 640 });
                const page = await ctx.newPage();
                await tree(page, { lang: 'de', theme: theme === 'dark' ? 'dark' : undefined });
                await photo(page, true);
                await view(page);
                mkdirSync(dir!, { recursive: true });
                const shot = (what: string) => page.screenshot({ path: join(dir!, `S3-de-${size.name}-${theme}-${what}.png`) });
                if (size.touch && size.w < 640) await panel(page).locator('.mv-more').tap();
                if (size.touch) await markAct(page).tap(); else await markAct(page).click();
                await expect(viewer(page)).toHaveClass(/is-marking/);
                await page.evaluate(() => document.getElementById('image-viewer-hint')?.classList.remove('show'));
                const a = await at(page, 0.42, 0.36), b = await at(page, 0.58, 0.64);
                if (size.touch) await fingerDraw(page, a, b); else await drag(page, a, b);
                await expect(picker(page)).toBeVisible();
                await picker(page).locator('.mdlg-attach-search').fill('Bohumila');
                await expect(pickRow(page, LONG)).toBeVisible();
                await shot('pick');
                const check = await page.evaluate((whole) => {
                    const over: string[] = [];
                    const box = document.querySelector<HTMLElement>('.pr-pick-overlay .mdlg--pick')!;
                    const r = box.getBoundingClientRect();
                    if (r.left < -0.5 || r.right > window.innerWidth + 0.5 || r.top < -0.5 || r.bottom > window.innerHeight + 0.5) over.push('box past the edge');
                    if (box.scrollWidth > box.clientWidth + 1) over.push('box overflows');
                    for (const row of box.querySelectorAll<HTMLElement>('.mdlg-pick')) {
                        if (row.scrollWidth > row.clientWidth + 1) over.push(`row overflows: ${row.textContent}`);
                        const nm = row.querySelector<HTMLElement>('.nm')!.getBoundingClientRect();
                        const yr = row.querySelector<HTMLElement>('.yr')?.getBoundingClientRect();
                        const tag = row.querySelector<HTMLElement>('.tag')?.getBoundingClientRect();
                        if (yr && yr.left < nm.right - 0.5) over.push('years over the name');
                        if (tag && yr && tag.left < yr.right - 0.5) over.push('tag over the years');
                    }
                    const named = [...box.querySelectorAll<HTMLElement>(".mdlg-pick")].find(x => x.title === whole);
                    if (!named) over.push('no title with the whole name');
                    const foot = box.querySelector<HTMLElement>('.mdlg-pick-foot')!;
                    if (foot.scrollWidth > foot.clientWidth + 1) over.push('foot overflows');
                    return over;
                }, LONG);
                expect(check).toEqual([]);
                // Move the frame here (Bohumil has one).
                await picker(page).locator('.mdlg-attach-search').fill('Bohumil Prouzal');
                if (size.touch) await pickRow(page, 'Bohumil Prouzal').tap(); else await pickRow(page, 'Bohumil Prouzal').click();
                await expect(picker(page).locator('.mdlg-pick-move')).toBeVisible();
                await shot('move');
                const btns = await page.evaluate(() => {
                    const b = document.querySelector<HTMLElement>('.pr-pick-overlay .mdlg-pick-btns')!;
                    const box = document.querySelector<HTMLElement>('.pr-pick-overlay .mdlg--pick')!.getBoundingClientRect();
                    return [...b.children].every(x => { const r = x.getBoundingClientRect(); return r.right <= box.right + 0.5 && r.left >= box.left - 0.5; });
                });
                expect(btns).toBe(true);
                await page.keyboard.press('Escape');
                await expect(picker(page)).toHaveCount(0);
                await ctx.close();
            });
        }
    }
});
