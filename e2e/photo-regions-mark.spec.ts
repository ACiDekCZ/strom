import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openApp, seedSetting, seedTree } from './helpers.js';
import {
    fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, BRIDGE, UUID, FakeBridge,
} from './research-bridge.js';

/**
 * Marking frames of people and houses on a photo (spec 188 §2, §7, §12): "Mark
 * in the photo" in the viewer's panel turns the viewer into marking — the bar
 * with Done in the position's place, ‹ › gone, Names on and locked; a drag
 * draws a frame (an unknown person until §3 asks who), a drag inside the
 * selected one moves it, Delete deletes it with its undo; Esc drops the
 * selection, then ends marking (the viewer stays). A phone draws with a
 * finger. A research's file: the action greyed while the research is off
 * (with the sentence why) and for an older research (its own sentence).
 * Invented data (Prouzal, Kvitelka, Bělokamen).
 *
 * PR_SNAPS=<folder>: the layout check's shots (de, 1440 / 1024 / 390 / 844,
 * light and dark): the bar overlaps neither × nor the edge.
 */

const DESKTOP = { width: 1440, height: 900 };

const viewer = (page: Page) => page.locator('#attachment-overlay');
const layer = (page: Page) => page.locator('#image-viewer-regions');
const panel = (page: Page) => page.locator('#image-viewer-panel');
const bar = (page: Page) => page.locator('#image-viewer-mark');
const markAct = (page: Page) => panel(page).locator('[data-action="markRegions"]');

async function tree(page: Page, opts: { lang?: string; theme?: 'dark' } = {}): Promise<void> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    await openApp(page);
    await seedTree(page, {
        b1: { firstName: 'Bohumil', lastName: 'Prouzal', birthPlace: 'Bělokamen', birthDate: '1898', partners: ['b2'] },
        b2: { firstName: 'Marie', lastName: 'Prouzalová', gender: 'female', birthDate: '1902' },
        b4: { firstName: 'Bohumila', lastName: 'Kvitelková-Prouzalová', gender: 'female', parents: ['b1', 'b2'], birthDate: '1926' },
    }, 'Prouzal', 'b4');
    if (opts.theme) await page.evaluate((t) => window.Strom.SettingsManager.setTheme(t), opts.theme);
}

/** A drawn 1200 × 800 photo of the tree (Bohumil's), with one frame of Bohumil when `frame`. */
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

/** A point of the picture (fractions) on the page. */
async function at(page: Page, fx: number, fy: number): Promise<{ x: number; y: number }> {
    const r = await page.locator('#attachment-overlay-img').boundingBox();
    return { x: r!.x + fx * r!.width, y: r!.y + fy * r!.height };
}

const stored = (page: Page, id: string) => page.evaluate((id) => window.Strom.DataManager.getMedia(id)?.regions ?? [], id) as Promise<Array<{ id: string; x: number; y: number; w: number; h: number; kind: string; personId?: string; state: string; by: string }>>;

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }): Promise<void> {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
}

test.describe('Marking frames, a computer', () => {
    test.use({ viewport: DESKTOP });

    test('draw a frame, move it, delete it and undo; Esc drops the selection, then ends marking', async ({ page }) => {
        await tree(page);
        const id = await photo(page);
        await view(page);
        await expect(markAct(page)).toHaveText('Mark in the photo');
        await expect(markAct(page)).not.toHaveAttribute('aria-disabled', 'true');
        await markAct(page).click();
        // The bar instead of the position, ‹ › gone, Names on and locked; the first time the hint how the photo moves.
        await expect(viewer(page)).toHaveClass(/is-marking/);
        await expect(bar(page)).toBeVisible();
        await expect(bar(page)).toContainText('Marking');
        await expect(bar(page).locator('button')).toHaveText('Done');
        await expect(page.locator('#image-viewer-pos')).toBeHidden();
        await expect(page.locator('#image-viewer-names')).toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#image-viewer-hint')).toContainText('Space');

        // A drag draws a frame: an unknown person, the tree's file has it at once.
        const a = await at(page, 0.45, 0.4), b = await at(page, 0.55, 0.6);
        await drag(page, a, b);
        await expect.poll(async () => (await stored(page, id)).length).toBe(1);
        const drawn = (await stored(page, id))[0];
        expect(drawn).toMatchObject({ kind: 'person', by: 'user', state: 'confirmed' });
        expect(drawn.personId).toBeUndefined();
        expect(drawn.x).toBeCloseTo(0.45, 1);
        expect(drawn.w).toBeCloseTo(0.1, 1);
        // Who is in it is asked (§3); Esc leaves an unknown person.
        await expect(page.locator('.pr-pick-overlay')).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator('.pr-pick-overlay')).toHaveCount(0);
        expect((await stored(page, id))[0].personId).toBeUndefined();
        await expect(layer(page).locator('.pr-frame.is-sel')).toHaveCount(1);
        await expect(layer(page).locator('.pr-frame.is-sel .pr-handle')).toHaveCount(8);
        // A drag smaller than 20 px on the screen draws nothing.
        const c = await at(page, 0.1, 0.1);
        await drag(page, c, { x: c.x + 10, y: c.y + 10 });
        expect((await stored(page, id)).length).toBe(1);
        await expect(layer(page).locator('.pr-frame.is-sel')).toHaveCount(0);

        // A click selects it (its menu: Delete frame); a drag inside moves it.
        const mid = await at(page, 0.5, 0.5);
        await page.mouse.click(mid.x, mid.y);
        await expect(page.locator('#pr-region-menu')).toBeVisible();
        await expect(page.locator('#pr-region-menu .materials-item-menu-head')).toContainText('person frame');
        await expect(page.locator('#pr-region-menu .materials-item-menu-row.is-danger')).toHaveText('Delete frame');
        await page.keyboard.press('Escape');
        await expect(page.locator('#pr-region-menu')).toHaveCount(0);
        await drag(page, mid, { x: mid.x + 60, y: mid.y });
        await expect.poll(async () => (await stored(page, id))[0].x).toBeGreaterThan(drawn.x + 0.03);
        // The frame stays inside the photo however far it goes.
        await drag(page, { x: mid.x + 60, y: mid.y }, { x: mid.x + 2000, y: mid.y });
        await expect.poll(async () => { const r = (await stored(page, id))[0]; return r.x + r.w; }).toBeCloseTo(1, 3);

        // Delete: gone, the toast offers its undo; Undo brings it back.
        await page.keyboard.press('Delete');
        await expect.poll(async () => (await stored(page, id)).length).toBe(0);
        const toast = page.locator('.undo-toast-over-viewer, .toast').filter({ hasText: 'Frame deleted' }).first();
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(async () => (await stored(page, id)).length).toBe(1);
        await expect(layer(page).locator('.pr-frame')).toHaveCount(1);

        // Tab selects it, Esc drops the selection, Esc again ends marking; the viewer stays.
        await page.keyboard.press('Tab');
        await expect(layer(page).locator('.pr-frame.is-sel')).toHaveCount(1);
        await page.keyboard.press('Escape');
        await expect(layer(page).locator('.pr-frame.is-sel')).toHaveCount(0);
        await expect(viewer(page)).toHaveClass(/is-marking/);
        await page.keyboard.press('Escape');
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
        await expect(viewer(page)).toHaveClass(/active/);
        await expect(bar(page)).toBeHidden();
        await expect(page.locator('#image-viewer-names')).not.toHaveAttribute('aria-disabled', 'true');
    });

    test('two photos: ‹ › go away and → moves the photo, never to the next one; after Done → goes on', async ({ page }) => {
        await tree(page);
        await photo(page);
        await photo(page);
        await view(page);
        await expect(viewer(page)).not.toHaveClass(/is-single/);
        await markAct(page).click();
        await expect(viewer(page)).toHaveClass(/is-marking/);
        await expect(page.locator('.image-viewer-next')).toBeHidden();
        const pos = await page.locator('#image-viewer-pos').textContent();
        expect(pos).toMatch(/^1\b/);
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowLeft');
        await expect(viewer(page)).toHaveClass(/is-marking/);
        expect(await page.locator('#image-viewer-pos').textContent()).toBe(pos);
        await bar(page).locator('button').click();
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
        await expect(page.locator('.image-viewer-next')).toBeVisible();
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('#image-viewer-pos')).toHaveText(/^2\b/);
    });
});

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

test.describe('Marking frames, a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a finger draws a frame; the bar spans the width, the zoom bar gives way', async ({ page }) => {
        await tree(page);
        const id = await photo(page);
        await view(page);
        // The collapsed sheet shows two actions: All details shows the rest.
        await panel(page).locator('.mv-more').tap();
        await markAct(page).tap();
        await expect(viewer(page)).toHaveClass(/is-marking/);
        await expect(bar(page)).toContainText('draw with a finger');
        await expect(page.locator('.image-viewer-tools')).toBeHidden();
        const box = (await bar(page).boundingBox())!;
        expect(box.x).toBeCloseTo(8, 0);
        expect(box.x + box.width).toBeCloseTo(390 - 8, 0);

        const a = await at(page, 0.3, 0.3), b = await at(page, 0.7, 0.7);
        await fingerDraw(page, a, b);
        await expect.poll(async () => (await stored(page, id)).length).toBe(1);
        // Who is in it is asked in a sheet (§3); Cancel leaves an unknown person.
        await page.locator('.pr-pick-overlay .mdlg-pick-foot .mdlg-btn').tap();
        await expect(page.locator('.pr-pick-overlay')).toHaveCount(0);
        await expect(layer(page).locator('.pr-frame.is-sel .pr-handle')).toHaveCount(8);
        await bar(page).locator('button').tap();
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
        await expect(page.locator('.image-viewer-tools')).toBeVisible();
    });
});

test.describe('Marking frames, a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true });

    test('the bar spans the stage beside the panel with its whole sentence, × hidden until Done', async ({ page }) => {
        await tree(page, { lang: 'de' });
        await photo(page, true);
        await view(page);
        await markAct(page).tap();
        await expect(viewer(page)).toHaveClass(/is-marking/);
        await expect(bar(page)).toContainText('mit dem Finger zeichnen');
        await expect(page.locator('.image-viewer-tools')).toBeHidden();
        const stage = (await page.locator('#image-viewer-stage').boundingBox())!;
        const box = (await bar(page).boundingBox())!;
        expect(box.x).toBeCloseTo(stage.x + 8, 0);
        expect(box.x + box.width).toBeCloseTo(stage.x + stage.width - 8, 0);
        const cut = await bar(page).locator('.iv-mark-text').evaluate(e => e.scrollWidth > e.clientWidth + 0.5);
        expect(cut).toBe(false);
        await bar(page).locator('button').tap();
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
        await expect(page.locator('.image-viewer-close')).toBeVisible();
    });
});

/** A research's file (the fake bridge): the action greyed while the research is off, and for an older research. */
test.describe('Marking frames, a research file', () => {
    test.use({ viewport: DESKTOP });

    async function research(page: Page, features: string[]): Promise<FakeBridge> {
        const material = fakeMaterial({ files: [materialFile(1, { title: 'Rodina 1931' })], people: { P0001: 'Bohumil Prouzal' } });
        const accepts = { sync: { auto: 'off' }, sources: true, verified: true, media: { max: 500 * 1024 * 1024, region: true, tasks: 'open' } };
        const ged = researchGed();
        const bridge = await fakeBridge(page, { accepts, features, material, treeGed: ged });
        await openResearch(page, { media: true, ged });
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts });
        await poll(page);
        return bridge;
    }

    async function openFile(page: Page): Promise<void> {
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile').first().click();
        await expect(viewer(page)).toHaveClass(/active/);
    }

    test('the research off: greyed, with the sentence why', async ({ page }) => {
        const bridge = await research(page, [...MATERIAL_FEATURES, 'material.regions']);
        await openFile(page);
        await expect(markAct(page)).toBeVisible();
        bridge.down = true;
        await poll(page);
        await page.evaluate(() => (window.Strom.UI as unknown as { materialViewerListChanged(): void }).materialViewerListChanged());
        await expect(markAct(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(panel(page).locator('.mv-off')).toBeVisible();
        await markAct(page).dispatchEvent('click');
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
    });

    test('an older research: greyed, with its sentence', async ({ page }) => {
        await research(page, [...MATERIAL_FEATURES]);
        await openFile(page);
        await expect(markAct(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(panel(page).locator('.mv-mark-older')).toHaveText(/newer version of the research/i);
        await markAct(page).dispatchEvent('click');
        await expect(viewer(page)).not.toHaveClass(/is-marking/);
    });
});

/** The layout check (role app): the bar overlaps neither the zoom bar nor the edge; shots for the package. */
test.describe('Marking frames, layout (de)', () => {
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
                const shot = (what: string) => page.screenshot({ path: join(dir!, `S2-de-${size.name}-${theme}-${what}.png`) });
                if (size.touch && size.w < 640) await panel(page).locator('.mv-more').tap();
                if (size.touch) await markAct(page).tap(); else await markAct(page).click();
                await expect(viewer(page)).toHaveClass(/is-marking/);
                await page.evaluate(() => document.getElementById('image-viewer-hint')?.classList.remove('show'));
                await shot('mode');
                // The frame selected: its name in the bar, its handles, its menu.
                const head = await at(page, 0.3, 0.5);
                if (size.touch) await page.touchscreen.tap(head.x, head.y); else await page.mouse.click(head.x, head.y);
                await expect(layer(page).locator('.pr-frame.is-sel')).toHaveCount(1);
                await expect(bar(page)).toContainText('Bohumil Prouzal');
                await shot('selected');
                const check = await page.evaluate(() => {
                    const over: string[] = [];
                    const b = document.getElementById('image-viewer-mark')!;
                    const r = b.getBoundingClientRect();
                    if (r.left < 0 || r.right > window.innerWidth + 0.5) over.push('bar past the edge');
                    if (r.height > 46) over.push('bar wraps');
                    const tools = document.querySelector<HTMLElement>('.image-viewer-tools')!;
                    const t = tools.getBoundingClientRect();
                    if (t.width && r.right > t.left && r.top < t.bottom && t.top < r.bottom) over.push('bar under the zoom bar');
                    const stage = document.getElementById('image-viewer-stage')!.getBoundingClientRect();
                    if (r.right > stage.right + 0.5) over.push('bar over the panel');
                    // A phone (upright or sideways): the bar across the stage, its sentence whole, no zoom bar.
                    if (window.innerWidth <= 640 || (window.innerWidth <= 1024 && window.innerHeight <= 500)) {
                        const t = b.querySelector<HTMLElement>('.iv-mark-text')!;
                        if (t.scrollWidth > t.clientWidth + 0.5) over.push('sentence cut');
                        if (Math.abs(r.right - (stage.right - 8)) > 1) over.push('bar not across the stage');
                        if (tools.offsetParent) over.push('zoom bar shown');
                    }
                    return over;
                });
                expect(check).toEqual([]);
                await ctx.close();
            });
        }
    }
});
