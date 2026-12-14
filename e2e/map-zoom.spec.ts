import { test, expect, Page } from '@playwright/test';
import { openApp, card } from './helpers.js';

/**
 * Smooth zoom of the maps (spec 145 T16, 1214): the + / − buttons, a wheel's
 * notch and a double click glide to the next whole level (the old tiles grow
 * or shrink meanwhile, then the tiles of the new level); a touchpad and a
 * two-finger pinch follow by fractions of a level and settle on a whole one;
 * with reduced motion every zoom is a jump as before. The house page's map
 * glides the same way (the same code). The tile server is answered locally.
 *
 * The suite runs with reducedMotion 'reduce' (playwright.config.ts): the
 * glide's tests switch it back.
 */

const PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
);

async function stubTiles(page: Page): Promise<void> {
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: PNG }));
    await page.addInitScript(() => {
        const raw = localStorage.getItem('strom-settings');
        const settings = raw ? JSON.parse(raw) : {};
        settings.mapTiles = true;
        localStorage.setItem('strom-settings', JSON.stringify(settings));
    });
}

async function openMap(page: Page, motion: boolean): Promise<void> {
    await stubTiles(page);
    await openApp(page);
    if (motion) await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    // The view switch is in the bar on a desktop, in a menu on a phone: the same call for both.
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map'));
    await expect(page.locator('#map-container .map-tile').first()).toBeVisible();
    await expect.poll(async () => Number.isInteger(await zoom(page))).toBe(true);
}

const zoom = (page: Page): Promise<number> => page.evaluate(() => window.Strom.UI.mapZoom);

/** Record the map's zoom and the width of a tile of its view on every frame. */
async function record(page: Page): Promise<void> {
    await page.evaluate(() => {
        const w = window as unknown as { __zoomRec: Array<{ z: number; w: string }>; __zoomRaf: number };
        if (w.__zoomRaf) cancelAnimationFrame(w.__zoomRaf);
        w.__zoomRec = [];
        const loop = (): void => {
            const t = document.querySelector<HTMLElement>('#map-container .map-tile:not([data-backdrop])');
            w.__zoomRec.push({ z: window.Strom.UI.mapZoom, w: t?.style.width ?? '' });
            w.__zoomRaf = requestAnimationFrame(loop);
        };
        loop();
    });
}

const recorded = (page: Page): Promise<Array<{ z: number; w: string }>> =>
    page.evaluate(() => (window as unknown as { __zoomRec: Array<{ z: number; w: string }> }).__zoomRec);

/** The levels of the tiles the view shows (not the old ones kept under them until the new come). */
const tileLevels = (page: Page): Promise<number[]> => page.evaluate(() => [...new Set(
    [...document.querySelectorAll<HTMLImageElement>('#map-container .map-tile:not([data-backdrop])')]
        .map(img => Number(/tile\.openstreetmap\.org\/(\d+)\//.exec(img.dataset.tileUrl ?? '')?.[1])),
)]);

/** At rest on level `z`: the tiles all of it, none of the old level left under them, unscaled. */
async function expectAtRest(page: Page, z: number): Promise<void> {
    await expect.poll(() => zoom(page)).toBe(z);
    await expect.poll(() => tileLevels(page)).toEqual([z]);
    await expect(page.locator('#map-container .map-tile[data-backdrop]')).toHaveCount(0);
    expect(await page.locator('#map-container .map-tile').evaluateAll(els => els.every(e => (e as HTMLElement).style.width === ''))).toBe(true);
}

/** A spot on the map itself (a tile, nothing of the map's own over it), in page coordinates. */
async function emptySpot(page: Page): Promise<{ x: number; y: number }> {
    return page.evaluate(() => {
        const r = document.getElementById('map-container')!.getBoundingClientRect();
        for (let fy = 0.35; fy <= 0.8; fy += 0.05) {
            for (let fx = 0.2; fx <= 0.8; fx += 0.05) {
                const x = r.left + r.width * fx, y = r.top + r.height * fy;
                const el = document.elementFromPoint(x, y);
                if (el?.matches('.map-tile, .map-tiles, .map-canvas, .map-lines')) return { x, y };
            }
        }
        throw new Error('no empty spot on the map');
    });
}

test.describe('Smooth map zoom', () => {
    test('+ and − glide to the next whole level: the old tiles scaled meanwhile, then sharp tiles of the new level', async ({ page }) => {
        await openMap(page, true);
        const z0 = await zoom(page);
        await expectAtRest(page, z0);

        await record(page);
        await page.locator('#map-container .map-zoom-in').click();
        await expectAtRest(page, z0 + 1);
        const rec = await recorded(page);
        // On its way: zooms between the two levels, the old tiles grown (wider than 256 px).
        expect(rec.some(r => r.z > z0 && r.z < z0 + 1)).toBe(true);
        expect(rec.some(r => parseFloat(r.w) > 256)).toBe(true);
        expect(rec.every(r => r.z >= z0 && r.z <= z0 + 1)).toBe(true);

        await record(page);
        await page.locator('#map-container .map-zoom-out').click();
        await page.locator('#map-container .map-zoom-out').click();
        // Two clicks add up: two levels out, gliding.
        await expectAtRest(page, z0 - 1);
        const out = await recorded(page);
        expect(out.some(r => !Number.isInteger(r.z))).toBe(true);
        expect(out.some(r => r.w !== '' && parseFloat(r.w) < 256)).toBe(true);
    });

    test('a wheel notch glides one level; a touchpad follows by fractions and settles on a whole level', async ({ page }) => {
        await openMap(page, true);
        const z0 = await zoom(page);
        const at = await emptySpot(page);
        await page.mouse.move(at.x, at.y);

        await record(page);
        await page.mouse.wheel(0, -100);
        await expectAtRest(page, z0 + 1);
        expect((await recorded(page)).some(r => !Number.isInteger(r.z))).toBe(true);

        // A touchpad pinch (ctrlKey) of small steps: the zoom moves by fractions at once…
        const mid = await page.evaluate(({ x, y }) => {
            const el = document.getElementById('map-container')!;
            for (let i = 0; i < 6; i++) {
                el.dispatchEvent(new WheelEvent('wheel', { deltaY: -6, ctrlKey: true, clientX: x, clientY: y, bubbles: true, cancelable: true }));
            }
            return window.Strom.UI.mapZoom;
        }, at);
        expect(mid).toBeGreaterThan(z0 + 1);
        expect(mid).toBeLessThan(z0 + 2);
        expect(Number.isInteger(mid)).toBe(false);
        // …and, at rest, it settles on the next whole level (0.52 of a level past it).
        await expectAtRest(page, z0 + 2);
    });

    test('a double click on the map zooms in one level around it', async ({ page }) => {
        await openMap(page, true);
        const z0 = await zoom(page);
        const at = await emptySpot(page);
        await page.mouse.dblclick(at.x, at.y);
        await expectAtRest(page, z0 + 1);
    });

    test('reduced motion: + jumps a whole level at once, no glide', async ({ page }) => {
        await openMap(page, false);
        const z0 = await zoom(page);
        await record(page);
        await page.locator('#map-container .map-zoom-in').click();
        expect(await zoom(page)).toBe(z0 + 1);
        await expectAtRest(page, z0 + 1);
        expect((await recorded(page)).every(r => Number.isInteger(r.z) && (r.w === '' || r.w === '256px'))).toBe(true);
    });

    test.describe('on a phone', () => {
        test.use({ viewport: { width: 390, height: 844 } });

        test('a two-finger pinch follows the fingers and settles on a whole level once they are up', async ({ page }) => {
            await openMap(page, true);
            const z0 = await zoom(page);
            const mid = await page.evaluate(() => {
                const el = document.getElementById('map-container')!;
                const r = el.getBoundingClientRect();
                const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                const pe = (type: string, id: number, x: number) =>
                    new PointerEvent(type, { pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: 'touch' });
                el.dispatchEvent(pe('pointerdown', 1, cx - 50));
                el.dispatchEvent(pe('pointerdown', 2, cx + 50));
                // 1.6× the spread: 0.68 of a level, between two levels while the fingers are down.
                el.dispatchEvent(pe('pointermove', 1, cx - 80));
                el.dispatchEvent(pe('pointermove', 2, cx + 80));
                return { cx, cy };
            });
            await expect.poll(() => zoom(page)).toBeGreaterThan(z0 + 0.6);
            const during = await zoom(page);
            expect(during).toBeLessThan(z0 + 1);
            await page.evaluate(({ cx, cy }) => {
                const el = document.getElementById('map-container')!;
                const pe = (type: string, id: number, x: number) =>
                    new PointerEvent(type, { pointerId: id, clientX: x, clientY: cy, bubbles: true, cancelable: true, pointerType: 'touch' });
                el.dispatchEvent(pe('pointerup', 1, cx - 80));
                el.dispatchEvent(pe('pointerup', 2, cx + 80));
            }, mid);
            await expectAtRest(page, z0 + 1);
        });
    });

    test('the house page\'s map: − glides to the next level out, its tiles then of that level', async ({ page }) => {
        await stubTiles(page);
        await openApp(page);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.getByRole('button', { name: 'Try the small sample' }).click();
        await expect(card(page, 'Johan')).toBeVisible();
        // A house with its own point (by a person): the page opens at the street's zoom.
        const key = await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            const p = (Object.values(dm.getData().persons) as { id: string; firstName: string }[]).find(x => x.firstName === 'Johan')!;
            dm.updatePerson(p.id as never, { birthPlace: 'Brodek', birthAddress: 'čp. 16' } as never);
            const id = 'brodek|16';
            dm.setHousesUserData({ [id]: { location: { lat: 49.6118, lng: 15.2251, how: 'manual' } } } as never, 'Brodek čp. 16');
            window.Strom.UI.openHousePage(id);
            return id;
        });
        const map = page.locator('#house-page-modal #hp-sec-map');
        await expect(map.locator('.hmap-tiles img').first()).toHaveAttribute('data-tile-url', /tile\.openstreetmap\.org\/17\//);
        const levels = (): Promise<number[]> => map.locator('.hmap-tiles img:not([data-backdrop])').evaluateAll(els => [...new Set(els.map(e =>
            Number(/tile\.openstreetmap\.org\/(\d+)\//.exec((e as HTMLImageElement).dataset.tileUrl ?? '')?.[1])))]);
        const widths = await map.locator('.hmap-tiles').evaluate(layer => new Promise<string[]>(resolve => {
            const seen: string[] = [];
            const loop = (t0: number) => (ts: number): void => {
                const img = layer.querySelector<HTMLElement>('img:not([data-backdrop])');
                if (img) seen.push(img.style.width);
                if (ts - t0 < 600) requestAnimationFrame(loop(t0));
                else resolve(seen);
            };
            requestAnimationFrame(ts => loop(ts)(ts));
            (layer.closest('.hmap') as HTMLElement).querySelector<HTMLButtonElement>('.hmap-zout')!.click();
        }));
        // On its way the tiles of 17 shrank (narrower than 256 px); at rest tiles of 16.
        expect(widths.some(w => w !== '' && parseFloat(w) < 256)).toBe(true);
        await expect.poll(levels).toEqual([16]);
        await expect(map.locator('.hmap-tiles img[data-backdrop]')).toHaveCount(0);
        expect(key).toBe('brodek|16');
    });
});
