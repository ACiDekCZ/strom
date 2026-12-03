import { test, expect, Page, CDPSession } from '@playwright/test';
import { openApp, createFirstPerson } from './helpers.js';
import { syntheticTree } from '../src/__tests__/helpers/synthetic-tree.js';

/**
 * A zoom on a large rendered family (NALEZY 3. 12.: on a phone the pinch and
 * the +/− buttons stuttered in the family view, the pan did not). While a
 * zoom runs only the canvas's transform changes: the scale's classes
 * (zoom-far, …) and variables (--zoom-inv, --tree-zoom), which every card
 * reads, follow once when it ends (src/zoom.ts apply). Nothing of the cards
 * is drawn anew meanwhile. Where the zoom lands (scale, the point under the
 * fingers kept) is as before. A pinch that starts on a card opens no sheet.
 * Invented data only (src/__tests__/helpers/synthetic-tree.ts).
 */

test.describe('a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    /** A synthetic tree whose focus has the largest family around: the family view draws some fifty cards. */
    async function largeFamily(page: Page): Promise<number> {
        const { data } = syntheticTree({ persons: 1200, seed: 11 });
        let focus = '', best = -1;
        for (const p of Object.values(data.persons)) {
            if (p.isPlaceholder) continue;
            const kids = new Set<string>();
            for (const u of p.partnerships ?? []) for (const c of data.partnerships[u]?.childIds ?? []) kids.add(c);
            const sibs = p.parentIds.reduce((n, par) => n + (data.persons[par]?.childIds.length ?? 0), 0);
            const score = kids.size * 3 + sibs + p.parentIds.length * 4;
            if (score > best) { best = score; focus = p.id; }
        }
        const started = page.waitForEvent('console', { predicate: m => /^Strom v\S+ initialized/.test(m.text()) });
        await openApp(page);
        await started;
        return page.evaluate(async ({ data, focus }) => {
            const S = window.Strom;
            await S.DataManager.importAsNewTree(data, 'Synthetic');
            S.TreeRenderer.setFocus(focus);
            await S.TreeRenderer.renderAsync();
            S.ZoomPan.centerOnFocusWithContext();
            // The names fitted into the cards after the drawing (fonts, idle time): the cards at rest first.
            await document.fonts.ready;
            await new Promise<void>((resolve) => {
                let timer = setTimeout(done, 400);
                const mo = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(done, 400); });
                function done() { mo.disconnect(); resolve(); }
                mo.observe(document.getElementById('tree-canvas')!, { attributes: true, childList: true, subtree: true });
            });
            return document.querySelectorAll('#tree-canvas .person-card').length;
        }, { data, focus });
    }

    /** What the scale shows on the canvas now: its classes, its variables, how often they were set. */
    const shown = (page: Page) => page.evaluate(() => {
        const c = document.getElementById('tree-canvas')!;
        return {
            writes: window.Strom.ZoomPan.scaleStyleWrites as number,
            far: c.classList.contains('zoom-far'),
            inv: Number(c.style.getPropertyValue('--zoom-inv')),
            zoom: Number(c.style.getPropertyValue('--tree-zoom')),
        };
    });

    /** Watch the canvas: whether anything of the cards changes, the tree is drawn anew or the canvas's classes change. */
    const watch = (page: Page) => page.evaluate(() => {
        const w = window as unknown as { __seen: string[]; __watch: MutationObserver };
        w.__seen = [];
        const canvas = document.getElementById('tree-canvas')!;
        w.__watch = new MutationObserver((list) => {
            for (const m of list) {
                const el = m.target as Element;
                if (m.type === 'childList' && el === canvas) w.__seen.push('canvas children');
                // A finger coming onto a card places its "+ child" tab (pointerenter, renderer.placeChildAddTab): not a zoom's.
                else if (el.closest?.('.person-card') && !el.closest('.card-edge')) w.__seen.push(`card ${m.type} ${m.attributeName ?? ''}`);
                else if (el === canvas && m.attributeName === 'class') w.__seen.push('canvas class');
            }
        });
        w.__watch.observe(canvas, { attributes: true, childList: true, subtree: true });
    });
    const seen = (page: Page) => page.evaluate(() => {
        const w = window as unknown as { __seen: string[]; __watch: MutationObserver };
        w.__watch.takeRecords();
        return [...new Set(w.__seen)];
    });

    /** Two fingers on the screen around (cx, cy), `d` px apart, side by side. */
    const fingers = (cx: number, cy: number, d: number) => [{ x: cx - d / 2, y: cy, id: 1 }, { x: cx + d / 2, y: cy, id: 2 }];

    test('a pinch changes only the transform while it lasts; the scale\'s classes and variables follow once at its end; scale and the point under the fingers as before', async ({ page }) => {
        test.setTimeout(120_000);
        expect(await largeFamily(page)).toBeGreaterThan(40);
        const cdp: CDPSession = await page.context().newCDPSession(page);
        const before = await page.evaluate(() => window.Strom.ZoomPan.getTransform());
        expect(before.scale).toBeCloseTo(0.75, 5);
        const at = await shown(page);
        expect(at.far).toBe(false);
        expect(at.inv).toBeCloseTo(1 / 0.75, 5);

        // Out from 0.75 past the far band (0.55): 200 px between the fingers down to 100 → 0.375.
        const box = (await page.locator('#tree-container').boundingBox())!;
        const cx = 195, cy = 420;
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(cx, cy, 200) });
        await watch(page);
        for (let i = 1; i <= 10; i++) {
            await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(cx, cy, 200 - 10 * i) });
        }
        // Meanwhile: the scale has changed, the canvas's classes and variables not, no card was touched.
        expect(await page.evaluate(() => window.Strom.ZoomPan.getScale())).toBeCloseTo(0.375, 5);
        expect(await shown(page)).toEqual(at);
        await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
        expect(await seen(page)).toEqual([]);

        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        // At its end the classes and variables of the scale reached, set once.
        await expect.poll(async () => (await shown(page)).writes).toBe(at.writes + 1);
        const end = await shown(page);
        expect(end.far).toBe(true);
        expect(end.inv).toBeCloseTo(1 / 0.375, 5);
        expect(end.zoom).toBeCloseTo(0.375, 5);
        await expect(page.locator('#tree-canvas')).not.toHaveClass(/is-moving/);
        // The world point under the fingers stayed where it was on the screen.
        const after = await page.evaluate(() => window.Strom.ZoomPan.getTransform());
        expect(after.scale).toBeCloseTo(0.375, 5);
        const px = cx - box.x, py = cy - box.y;
        const wx = (px - before.tx) / before.scale, wy = (py - before.ty) / before.scale;
        expect(wx * after.scale + after.tx).toBeCloseTo(px, 3);
        expect(wy * after.scale + after.ty).toBeCloseTo(py, 3);
        await cdp.detach();
    });

    test('the + and − buttons: one setting of the scale\'s classes and variables per zoom, where it lands', async ({ page }) => {
        test.setTimeout(120_000);
        expect(await largeFamily(page)).toBeGreaterThan(40);
        const at = await shown(page);
        await watch(page);
        await page.evaluate(() => window.Strom.ZoomPan.zoomOut());
        await expect.poll(() => page.evaluate(() => window.Strom.ZoomPan.getScale())).toBeCloseTo(0.75 / 1.3, 5);
        await expect.poll(async () => (await shown(page)).writes).toBe(at.writes + 1);
        let now = await shown(page);
        expect(now.far).toBe(false);
        expect(now.zoom).toBeCloseTo(0.75 / 1.3, 5);
        expect(now.inv).toBeCloseTo(1.3 / 0.75, 5);
        // Below the far band: the class comes with the landing.
        await page.evaluate(() => window.Strom.ZoomPan.zoomOut());
        await expect.poll(() => page.evaluate(() => window.Strom.ZoomPan.getScale())).toBeCloseTo(0.75 / 1.69, 5);
        await expect.poll(async () => (await shown(page)).writes).toBe(at.writes + 2);
        now = await shown(page);
        expect(now.far).toBe(true);
        expect(now.zoom).toBeCloseTo(0.75 / 1.69, 5);
        // The tree was not drawn anew (what the cards do once the far band's class has come is theirs).
        expect(await seen(page)).not.toContain('canvas children');
    });

    test('a pinch that starts on a card opens no sheet (its first finger\'s long-press is given up)', async ({ page }) => {
        await page.clock.install();
        expect(await largeFamily(page)).toBeGreaterThan(40);
        const cdp = await page.context().newCDPSession(page);
        const card = (await page.locator('#tree-canvas .person-card.focused').boundingBox())!;
        const cx = card.x + card.width / 2, cy = card.y + card.height / 2;
        // The fingers land one after the other on the card (touchstart with one, then with two).
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(cx, cy, 20) });
        // The fingers barely move: neither of them gives the long-press up by moving.
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(cx, cy, 24) });
        await page.clock.fastForward(800);
        await expect(page.locator('.bottom-sheet')).toHaveCount(0);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await page.clock.fastForward(800);
        await expect(page.locator('.bottom-sheet')).toHaveCount(0);
        await cdp.detach();
    });
});

test.describe('a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('a wheel zoom sets the scale\'s classes and variables once, when the wheel is quiet', async ({ page }) => {
        await openApp(page);
        await createFirstPerson(page, 'Ondřej', 'Lísek');
        await page.evaluate(() => window.Strom.ZoomPan.centerOnFocusWithContext());
        const writes = () => page.evaluate(() => window.Strom.ZoomPan.scaleStyleWrites as number);
        const w0 = await writes();
        await page.locator('#tree-container').hover({ position: { x: 300, y: 300 } });
        for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 100);
        await expect.poll(() => page.evaluate(() => window.Strom.ZoomPan.getScale())).toBeCloseTo(0.75 * 0.9 ** 3, 5);
        await expect.poll(writes).toBe(w0 + 1);
        await expect(page.locator('#tree-canvas')).not.toHaveClass(/is-moving/);
        expect(Number(await page.evaluate(() => document.getElementById('tree-canvas')!.style.getPropertyValue('--tree-zoom')))).toBeCloseTo(0.75 * 0.9 ** 3, 5);
    });
});
