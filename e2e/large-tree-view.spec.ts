/**
 * A large tree shows its cards and lines after every kind of move, also far
 * beyond the largest place a browser can lay out (2^31/64 px, src/canvas-origin.ts).
 */
import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { allDrawn, CHILDREN_IN_VIEW, CHILDREN_OF_THOUSANDS, largeTree } from './large-tree.js';

/** The layout moved far to the right, past 33 554 432 px, as a tree of hundreds of thousands of cards may be. */
const farLayout = (page: Page, by = 36_000_000): Promise<void> => page.evaluate(by => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const R = window.Strom.TreeRenderer as any, own = R.viewLayoutSteps;
    R.viewLayoutSteps = function* (...a: unknown[]) {
        const r = yield* own.apply(R, a);
        for (const p of r.positions.values()) p.x += by;
        for (const c of r.connections) {
            for (const k of ['stemX', 'branchLeftX', 'branchRightX', 'connectorFromX', 'connectorToX']) c[k] += by;
            for (const d of c.drops) d.x += by;
        }
        for (const s of r.spouseLines) { s.xMin += by; s.xMax += by; }
        return r;
    };
}, by);

/** The cards the screen shows and how many of its points lie on a line or a card. */
const inView = (page: Page) => page.evaluate(() => {
    const box = document.getElementById('tree-container')!.getBoundingClientRect();
    const seen = [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].filter(c => {
        const r = c.getBoundingClientRect();
        return r.width > 0 && r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    });
    const lines = [...document.querySelectorAll<SVGGraphicsElement>('#tree-lines path, #tree-lines line')].filter(l => {
        const r = l.getBoundingClientRect();
        return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
    });
    // Seen from far they are one picture (src/card-picture.ts): its drawn points on the screen.
    const pic = document.querySelector<HTMLCanvasElement>('#tree-canvas > .cards-picture');
    const drawn = pic ? pic.getContext('2d')!.getImageData(0, 0, pic.width, pic.height).data.some((v, i) => i % 4 === 3 && v > 0) : false;
    return { cards: seen.length + (drawn ? 1 : 0), lines: lines.length, inDom: document.querySelectorAll('#tree-canvas > .person-card').length };
});
const showsTheTree = async (page: Page): Promise<void> => {
    await expect.poll(async () => { const v = await inView(page); return v.cards > 0 && v.lines > 0; }).toBe(true);
};
const center = (page: Page) => page.evaluate(() => {
    const r = document.getElementById('tree-container')!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
const drag = async (page: Page, dx: number, dy = 0): Promise<void> => {
    const c = await center(page);
    await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(c.x + dx, c.y + dy, { steps: 8 }); await page.mouse.up();
};

/** Every generation of the large tree drawn, the view on its focus. */
const wholeLargeTree = async (page: Page, children?: number): Promise<void> => {
    await largeTree(page, false, children);
    await page.evaluate(async () => {
        const { TreeRenderer, ZoomPan } = window.Strom;
        TreeRenderer.setFocusDepth(1, 9);
        await TreeRenderer.renderAsync();
        ZoomPan.centerOnPerson(TreeRenderer.getFocusPersonId()!);
    });
    await allDrawn(page);
};

test.beforeEach(async ({ page }) => { await openApp(page); });

for (const [far, children] of [[false, undefined], [true, undefined], [false, CHILDREN_IN_VIEW], [true, CHILDREN_IN_VIEW]] as const) {
    test.describe(`${far ? 'coordinates past the largest a browser lays out' : 'a large tree'}${children ? ', only the view on the page' : ''}`, () => {
        test.beforeEach(async ({ page }) => { if (far) await farLayout(page); await wholeLargeTree(page, children); });

        test('the focus is on the screen, with its lines', async ({ page }) => {
            await showsTheTree(page);
            const id = await page.evaluate(() => window.Strom.TreeRenderer.getFocusPersonId());
            await expect(page.locator(`#tree-canvas > .person-card[data-id="${id}"]`)).toBeInViewport();
        });

        test('a pan, a zoom, the whole tree and the centre show cards and lines', async ({ page }) => {
            await drag(page, -700); await showsTheTree(page);
            await drag(page, 500, -300); await showsTheTree(page);
            const c = await center(page);
            await page.mouse.move(c.x, c.y);
            for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120);
            await showsTheTree(page);
            await page.evaluate(() => window.Strom.ZoomPan.centerOnPerson(window.Strom.TreeRenderer.getFocusPersonId()!));
            await showsTheTree(page);
        });

        test('a click in the minimap shows the cards of that place', async ({ page }) => {
            const map = page.locator('#minimap-canvas');
            // Under the tree's strip: the view goes to its last generation, the widest one.
            const { width, height } = (await map.boundingBox())!;
            await map.click({ position: { x: width / 4, y: height - 4 } });
            await showsTheTree(page);
        });

        test('a jump to a person out of the view: their card is there', async ({ page }) => {
            const id = await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().persons).at(-1)!);
            await page.evaluate(id => window.Strom.ZoomPan.flyToPerson(id as never, 1, 300), id);
            await expect(page.locator(`#tree-canvas > .person-card[data-id="${id}"]`)).toBeInViewport();
        });
    });
}

test.describe('what the page holds of a tree of thousands', () => {
    test.beforeEach(async ({ page }) => { await wholeLargeTree(page, CHILDREN_IN_VIEW); });
    const ids = (page: Page) => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].map(c => c.dataset.id!));
    /** Wheel-free: the view moved by `dx` in steps, a frame each. */
    const pan = (page: Page, dx: number, steps = 20) => page.evaluate(async ([dx, steps]) => {
        for (let i = 0; i < steps; i++) { window.Strom.ZoomPan.shiftWorld(-dx / steps / window.Strom.ZoomPan.getTransform().scale, 0); await new Promise(r => requestAnimationFrame(r)); }
        await window.Strom.TreeRenderer.cardsDrawn();
    }, [dx, steps] as const);

    test('only the view and its surroundings, also after a long way, each person once and in the order of the layout', async ({ page }) => {
        expect(await page.evaluate(() => window.Strom.TreeRenderer.getPositions().size)).toBeGreaterThan(1000);
        for (const dx of [-9000, -9000, 30000, -6000]) {
            await pan(page, dx);
            const now = await ids(page);
            expect(now.length).toBeLessThanOrEqual(200);
            expect(new Set(now).size).toBe(now.length);
            const order = await page.evaluate(() => [...window.Strom.TreeRenderer.getPositions().keys()] as string[]);
            expect(now).toEqual(order.filter(id => now.includes(id)));
        }
    });

    test('every card the view should show is there once it stands', async ({ page }) => {
        for (const dx of [-3000, 7000, -2500]) {
            await pan(page, dx, 6);
            const missing = await page.evaluate(() => {
                const t = window.Strom.ZoomPan.getTransform(), box = document.getElementById('tree-container')!, R = window.Strom.TreeRenderer;
                return [...R.getPositions()].filter(([, p]) => {
                    const x = p.x * t.scale + t.tx, y = p.y * t.scale + t.ty;
                    return x > 0 && x < box.clientWidth && y > 0 && y < box.clientHeight;
                }).map(([id]) => id).filter(id => !document.querySelector(`#tree-canvas > .person-card[data-id="${id}"]`));
            });
            expect(missing).toEqual([]);
        }
    });

    test('the card in use stays: the keyboard keeps its place while the view goes far', async ({ page }) => {
        const card = page.locator('#tree-canvas > .person-card').first();
        const id = await card.getAttribute('data-id');
        await card.evaluate(c => { (c as HTMLElement).tabIndex = 0; (c as HTMLElement).focus(); });
        await pan(page, -9000); await pan(page, -9000);
        expect(await page.evaluate(() => document.activeElement?.closest<HTMLElement>('.person-card')?.dataset.id)).toBe(id);
    });

    test('a drag follows the pointer from the press on', async ({ page }) => {
        const c = await center(page), at = () => page.evaluate(() => window.Strom.ZoomPan.getTransform().tx);
        const from = await at();
        await page.mouse.move(c.x, c.y + 120); await page.mouse.down(); await page.mouse.move(c.x - 200, c.y + 120, { steps: 4 });
        expect(Math.abs(await at() - (from - 200))).toBeLessThan(12);
        await page.mouse.up();
    });

    test('at rest nothing of the tree changes and no frame is asked for again and again', async ({ page }) => {
        await pan(page, -2000);
        const work = await page.evaluate(async () => {
            await new Promise(r => setTimeout(r, 1500));
            let changes = 0, frames = 0;
            const own = window.requestAnimationFrame;
            window.requestAnimationFrame = f => { frames++; return own.call(window, f); };
            const seen = new MutationObserver(l => { changes += l.length; });
            seen.observe(document.getElementById('tree-container')!, { subtree: true, childList: true, attributes: true });
            await new Promise(r => setTimeout(r, 1500));
            seen.disconnect(); window.requestAnimationFrame = own;
            return { changes, frames };
        });
        expect(work.changes).toBe(0);
        // No loop: the rest of the page may answer a change of its own (the trees' menu on the research) once or twice.
        expect(work.frames).toBeLessThan(4);
    });

    test('a live load changes the card on the screen in its place and keeps the others', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const { DataManager, TreeRenderer } = window.Strom, focus = TreeRenderer.getFocusPersonId()!;
            const card = () => document.querySelector<HTMLElement>(`#tree-canvas > .person-card[data-id="${focus}"]`)!;
            const was = card().getBoundingClientRect().left;
            const data = JSON.parse(JSON.stringify(DataManager.getData()));
            data.persons[focus].firstName = 'Nanovo';
            DataManager.replaceWithSourceData(DataManager.getCurrentTreeId()!, data);
            for (let i = 0; i < 200 && !card()?.textContent?.includes('Nanovo'); i++) await new Promise(r => setTimeout(r, 25));
            await TreeRenderer.cardsDrawn();
            return { text: card().textContent, moved: Math.abs(card().getBoundingClientRect().left - was), held: document.querySelectorAll('#tree-canvas > .person-card').length };
        });
        expect(r.text).toContain('Nanovo');
        expect(r.moved).toBeLessThan(2);
        expect(r.held).toBeLessThanOrEqual(200);
        await showsTheTree(page);
    });
});

/** Too far to read: the cards of a large tree are one picture, the one under the pointer and the focus real cards over it. */
const farView = async (page: Page): Promise<void> => {
    await wholeLargeTree(page, CHILDREN_IN_VIEW);
    await page.evaluate(async () => { window.Strom.ZoomPan.fitToScreen(); });
    await expect.poll(() => page.evaluate(() => {
        const s = window.Strom.ZoomPan.getTransform().scale, was = (window as unknown as { __s?: number }).__s;
        (window as unknown as { __s?: number }).__s = s;
        return s === was && s < 0.3;
    }), { intervals: [200] }).toBe(true);
    await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(1);
    await allDrawn(page);
};
/** Someone in the picture without a card of their own, near the middle of the screen, and the place of their card. */
const someoneFar = (page: Page, nth = 0) => page.evaluate(nth => {
    const { ZoomPan, TreeRenderer, DataManager } = window.Strom, t = ZoomPan.getTransform(), box = document.getElementById('tree-container')!.getBoundingClientRect();
    const { cardWidth, cardHeight } = TreeRenderer.getCardBox();
    const all = [...TreeRenderer.getPositions()].map(([id, p]) => ({
        id: id as string, name: DataManager.getPerson(id)!.firstName, x: box.left + t.tx + (p.x + cardWidth / 2) * t.scale, y: box.top + t.ty + (p.y + cardHeight / 2) * t.scale,
    })).filter(c => document.elementFromPoint(c.x, c.y)?.classList.contains('cards-picture'));
    const mid = box.left + box.width / 2;
    return all.sort((a, b) => Math.abs(a.x - mid) - Math.abs(b.x - mid))[nth];
}, nth);
/** The picture's points as one number. */
const pictureHash = (page: Page) => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#tree-canvas > .cards-picture')!, d = new Uint32Array(c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data.buffer);
    let h = 0;
    for (const v of d) h = (h * 31 + v) | 0;
    return h;
});

test.describe('a large tree seen from far', () => {
    test.beforeEach(async ({ page }) => { await farView(page); });

    test('one picture instead of hundreds of cards, and the cards again from near', async ({ page }) => {
        const far = await inView(page);
        expect(far.cards).toBeGreaterThan(0);
        expect(far.inDom).toBeLessThanOrEqual(5);
        await page.evaluate(() => window.Strom.ZoomPan.centerOnPerson(window.Strom.TreeRenderer.getFocusPersonId()!));
        await page.evaluate(() => { const c = document.getElementById('tree-container')!, r = c.getBoundingClientRect();
            for (let i = 0; i < 300 && window.Strom.ZoomPan.getTransform().scale < 0.9; i++) c.dispatchEvent(new WheelEvent('wheel', { deltaY: -30, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); });
        await allDrawn(page);
        await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(0);
        await showsTheTree(page);
    });

    test('a pointer over someone brings their card, a click opens their menu', async ({ page }) => {
        const a = await someoneFar(page);
        await page.mouse.move(a.x, a.y);
        await expect(page.locator(`#tree-canvas > .person-card[data-id="${a.id}"]`)).toHaveCount(1);
        const b = await someoneFar(page, 3);
        await page.mouse.move(b.x, b.y);
        await expect(page.locator(`#tree-canvas > .person-card[data-id="${b.id}"]`)).toHaveCount(1);
        await expect(page.locator(`#tree-canvas > .person-card[data-id="${a.id}"]`)).toHaveCount(0);
        await page.mouse.click(b.x, b.y);
        await expect(page.locator('.context-menu:not(.context-submenu)')).toContainText(b.name);
    });

    test('a drag over the picture moves the tree and opens nothing', async ({ page }) => {
        const to = await someoneFar(page), by = 37, tx = () => page.evaluate(() => window.Strom.ZoomPan.getTransform().tx), from = await tx();
        // From an empty place of the picture to where someone's card comes under the pointer.
        const empty = await page.evaluate(({ x, y }) => {
            for (let dy = 0; dy < 60; dy++) for (const dx of [0, 9, 18]) {
                const el = document.elementFromPoint(x + dx, y + dy);
                const R = window.Strom.TreeRenderer as unknown as { personAtPoint(x: number, y: number): string | null };
                if (el?.classList.contains('cards-picture') && !R.personAtPoint(x + dx, y + dy)) return { x: x + dx, y: y + dy };
            }
            return null;
        }, to);
        expect(empty).not.toBeNull();
        await page.mouse.move(empty!.x, empty!.y); await page.mouse.down(); await page.mouse.move(empty!.x + by, empty!.y, { steps: 5 }); await page.mouse.up();
        await expect.poll(async () => Math.abs(await tx() - from)).toBeGreaterThan(by / 2);
        await expect(page.locator('.context-menu')).toHaveCount(0);
    });

    test('an agent at work on someone shows in the picture, and goes with the work', async ({ page }) => {
        // Near enough for the ring: the smallest zoom has none, on the cards neither.
        await pictureAt(page, 0.5);
        const { id } = await someoneFar(page);
        const work = (agent: string | null) => page.evaluate(([id, agent]) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const R = window.Strom.TreeRenderer as any, own = Object.getPrototypeOf(R).signalContext;
            window.Strom.DataManager.getPerson(id as never)!.refn = 'P0001';
            R.signalContext = () => ({ ...own.call(R), research: new Map(agent ? [['P0001', { agent }]] : []) });
            R.render();
        }, [id, agent] as const);
        await work(null);
        await allDrawn(page);
        const before = await pictureHash(page);
        await work('agent-matriky');
        await expect.poll(() => pictureHash(page)).not.toBe(before);
        if (process.env.STROM_SHOTS) await page.screenshot({ path: `${process.env.STROM_SHOTS}/agent-obraz.png` });
        await work(null);
        await expect.poll(() => pictureHash(page)).toBe(before);
    });

    test('a search, a selected person and the dark look show in the picture', async ({ page }) => {
        const plain = await pictureHash(page);
        await page.evaluate(() => window.Strom.TreeRenderer.setHighlight(new Set([...window.Strom.TreeRenderer.getPositions().keys()].filter((_, i) => i % 9 === 0))));
        await expect.poll(() => pictureHash(page)).not.toBe(plain);
        await page.evaluate(() => window.Strom.TreeRenderer.setHighlight(null));
        await expect.poll(() => pictureHash(page)).toBe(plain);
        const { id } = await someoneFar(page);
        await page.evaluate(id => window.Strom.TreeRenderer.setWindowSelected(id as never), id);
        await expect.poll(() => pictureHash(page)).not.toBe(plain);
        await page.evaluate(() => window.Strom.TreeRenderer.setWindowSelected(null));
        await expect.poll(() => pictureHash(page)).toBe(plain);
        await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
        await expect.poll(() => pictureHash(page)).not.toBe(plain);
    });
});

/** How a slow device shows the view once it rests: as the picture or as cards, and how many cards the page holds. */
const atRest = (page: Page) => page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const R = window.Strom.TreeRenderer as any;
    return { far: R.fromFar as boolean, cards: document.querySelectorAll('#tree-canvas > .person-card').length };
});

test.describe('a slow device: drawing the cards outlasts the move', () => {
    for (const [what, width, height, rate] of [['a computer', 1280, 720, 4], ['a phone', 390, 844, 10]] as const) {
        test(`${what}: once the picture stands for the cards at rest, the cards under it go`, async ({ page }) => {
            test.setTimeout(120_000);
            await page.setViewportSize({ width, height });
            await wholeLargeTree(page, CHILDREN_IN_VIEW);
            await page.evaluate(() => window.Strom.ZoomPan.fitToScreen());
            await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(1);
            await allDrawn(page);
            const cdp = await page.context().newCDPSession(page);
            await cdp.send('Emulation.setCPUThrottlingRate', { rate });
            await pictureAt(page, 0.5);
            await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(1);
            // Only the focus keeps a card of its own, with no move of the view after it came to rest.
            await expect.poll(() => atRest(page)).toEqual({ far: true, cards: 1 });
        });
    }
});

/** What the picture writes as letters in its next drawing, and how many bars it draws instead. */
const wordsDrawn = (page: Page) => page.evaluate(async () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const R = window.Strom.TreeRenderer as any, P = CanvasRenderingContext2D.prototype, own = P.fillText;
    const words: string[] = [];
    P.fillText = function (...a) { words.push(a[0]); return own.apply(this, a); };
    R.pictureStale();
    await new Promise(r => setTimeout(r, 50));
    await window.Strom.TreeRenderer.cardsDrawn();
    P.fillText = own;
    return words;
});
/** The large tree at this scale with more cards on the screen than it draws one by one (`limit`). */
const pictureAt = async (page: Page, scale: number, limit = 5): Promise<void> => {
    await wholeLargeTree(page, CHILDREN_IN_VIEW);
    await page.evaluate(async ([scale, limit]) => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const Z = window.Strom.ZoomPan as any, R = window.Strom.TreeRenderer as any;
        R.screenOfCards = () => limit;
        const t = Z.getTransform(), c = document.getElementById('tree-container')!;
        Z.setScaleAround((c.clientWidth / 2 - t.tx) / t.scale, (c.clientHeight / 2 - t.ty) / t.scale, scale);
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, [scale, limit]);
    await allDrawn(page);
};

test.describe('the picture of many cards says what the cards say', () => {
    for (const scale of [0.35, 0.5, 0.8]) {
        test(`the same words in the same places at the zoom ${scale}`, async ({ page }) => {
            await pictureAt(page, scale);
            await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(1);
            const words = await wordsDrawn(page), a = await someoneFar(page);
            expect(words.join(' ')).toContain(a.name);
            // The card itself over the picture: every text of it is one of the picture's.
            await page.mouse.move(a.x, a.y);
            const card = page.locator(`#tree-canvas > .person-card[data-id="${a.id}"]`);
            await expect(card).toHaveCount(1);
            const said = await card.evaluate(c => [...c.querySelectorAll('.name, .birth-date, .card-avatar-initials')].map(e => (e as HTMLElement).innerText.trim()).filter(Boolean));
            expect(said.length).toBeGreaterThan(0);
            for (const s of said) for (const line of s.split('\n')) expect(words.join(' ')).toContain(line);
        });
    }

    test('too small to read: bars, however few cards there are', async ({ page }) => {
        await pictureAt(page, 0.2, 400);
        await expect(page.locator('#tree-canvas > .cards-picture')).toHaveCount(1);
        expect(await wordsDrawn(page)).toEqual([]);
    });

    for (const scale of [0.2, 0.5]) {
        test(`the pointer and a click change neither what a card says nor its size at the zoom ${scale}`, async ({ page }) => {
            await pictureAt(page, scale);
            await page.mouse.move(2, 2);
            // The buttons a card offers under the pointer stand on its edge.
            await page.addStyleTag({ content: '.add-btn, .rel-link-icon { visibility: hidden; }' });
            const a = await someoneFar(page), size = await page.evaluate(() => window.Strom.TreeRenderer.getCardBox());
            // Inside the card: its frame is what marks it.
            const w = Math.floor(size.cardWidth * scale) - 8, h = Math.floor(size.cardHeight * scale) - 8;
            const inside = () => page.screenshot({ clip: { x: Math.round(a.x - w / 2), y: Math.round(a.y - h / 2), width: w, height: h }, animations: 'disabled' });
            const before = await inside();
            await page.mouse.move(a.x, a.y);
            const card = page.locator(`#tree-canvas > .person-card[data-id="${a.id}"]`);
            await expect(card).toHaveCount(1);
            expect((await card.boundingBox())!.width).toBeCloseTo(size.cardWidth * scale, 0);
            expect(await inside()).toEqual(before);
            await page.mouse.click(a.x, a.y);
            await expect(page.locator('.context-menu:not(.context-submenu)')).toBeVisible();
            await page.keyboard.press('Escape');
            await page.mouse.move(2, 2);
            await expect.poll(async () => (await inside()).equals(before)).toBe(true);
        });
    }

    test('a photo is in the picture as it is on the card', async ({ page }) => {
        await pictureAt(page, 0.5);
        const a = await someoneFar(page);
        await page.evaluate(id => {
            const c = document.createElement('canvas');
            c.width = c.height = 64;
            const g = c.getContext('2d')!;
            g.fillStyle = '#00ff00';
            g.fillRect(0, 0, 64, 64);
            window.Strom.DataManager.updatePerson(id as never, { photo: c.toDataURL('image/png') });
            window.Strom.TreeRenderer.render();
        }, a.id);
        const green = () => page.evaluate(() => {
            const c = document.querySelector<HTMLCanvasElement>('#tree-canvas > .cards-picture');
            if (!c) return 0;
            const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
            let n = 0;
            for (let i = 0; i < d.length; i += 4) if (d[i] < 30 && d[i + 1] > 225 && d[i + 2] < 30) n++;
            return n;
        });
        await expect.poll(green).toBeGreaterThan(80);
        // And no more than one head of it.
        expect(await green()).toBeLessThan(1000);
    });

    test('few cards at the same zoom are cards again once the view rests, and no small move goes to and fro', async ({ page }) => {
        await pictureAt(page, 0.5);
        const { count, seen } = await page.evaluate(() => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const R = window.Strom.TreeRenderer as any;
            return { count: R.onScreenPersonIds(48).length as number, seen: R.onScreenPersonIds(0).length as number };
        });
        expect(seen).toBeGreaterThan(5);
        /** The device's own number of cards now `limit`, the view moved a hair. */
        const withLimit = async (limit: number): Promise<number> => {
            await page.evaluate(async limit => {
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                (window.Strom.TreeRenderer as any).screenOfCards = () => limit;
                window.Strom.ZoomPan.shiftWorld(0.01, 0);
                await new Promise(r => requestAnimationFrame(r));
            }, limit);
            await allDrawn(page);
            return page.locator('#tree-canvas > .cards-picture').count();
        };
        expect(await withLimit(count + 2)).toBe(1);
        expect(await withLimit(count * 2)).toBe(0);
        expect(await withLimit(count + 2)).toBe(0);
        await showsTheTree(page);
    });
});

/** Everyone the picture shows has a photo of their own in the images' store: a green one. How many points of the picture are green. */
const everyonePhotographed = (page: Page): Promise<number> => page.evaluate(async () => {
    const { DataManager, TreeRenderer } = window.Strom;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = (TreeRenderer as any).onScreenPersonIds(0) as string[];
    const c = document.createElement('canvas');
    c.width = c.height = 200;
    const g = c.getContext('2d')!;
    g.fillStyle = '#00ff00';
    g.fillRect(0, 0, 200, 200);
    ids.forEach(id => {
        // Noise in the corner the round head hides: too long an address to stay in the tree's data.
        const noise = g.createImageData(24, 24);
        for (let i = 0; i < noise.data.length; i++) noise.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
        g.putImageData(noise, 0, 0);
        DataManager.updatePerson(id as never, { photo: c.toDataURL('image/png') });
    });
    // In the store, the tree holds their references: an element has only the placeholder until they are read.
    const stored = () => ids.every(id => !DataManager.getPerson(id as never)!.photo!.startsWith('data:'));
    for (let i = 0; i < 400 && !stored(); i++) await new Promise(r => setTimeout(r, 25));
    if (!stored()) throw new Error('the photos are not in the store');
    TreeRenderer.render();
    return ids.length;
});
const greenPoints = (page: Page): Promise<number> => page.evaluate(() => {
    const c = document.querySelector<HTMLCanvasElement>('#tree-canvas > .cards-picture');
    if (!c) return 0;
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 30 && d[i + 1] > 225 && d[i + 2] < 30) n++;
    return n;
});
/** The view over others, more than two screens away, and back over the same place. */
const thereAndBack = async (page: Page, between?: () => Promise<void>): Promise<void> => {
    const by = await page.evaluate(() => {
        const { ZoomPan, TreeRenderer } = window.Strom, t = ZoomPan.getTransform(), box = document.getElementById('tree-container')!;
        const x = (box.clientWidth / 2 - t.tx) / t.scale, y = (box.clientHeight / 2 - t.ty) / t.scale, w = box.clientWidth / t.scale, h = box.clientHeight / t.scale;
        const far = [...TreeRenderer.getPositions().values()].filter(p => Math.abs(p.y - y) < h / 3 && Math.abs(p.x - x) > 2 * w).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
        return far[0].x - x;
    });
    const go = async (dx: number): Promise<void> => {
        await page.evaluate(dx => { window.Strom.ZoomPan.shiftWorld(dx, 0); }, dx);
        await allDrawn(page);
    };
    await go(by);
    expect(await settledGreen(page)).toBe(0);
    expect((await inView(page)).cards).toBeGreaterThan(0);
    await between?.();
    await go(-by);
};
const settledGreen = async (page: Page): Promise<number> => {
    let was = -1;
    await expect.poll(async () => { const now = await greenPoints(page), same = now === was; was = now; return same; }, { intervals: [300] }).toBe(true);
    return was;
};
/** Photos read by the picture itself wait for `photosGo`, or never come. */
const photosHeld = (page: Page, fail = false): Promise<void> => page.evaluate(fail => {
    const own = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!, held: (() => void)[] = [];
    Object.defineProperty(HTMLImageElement.prototype, 'src', { ...own, set(this: HTMLImageElement, url: string) {
        if (!url.startsWith('blob:') || this.isConnected) { own.set!.call(this, url); return; }
        if (fail) own.set!.call(this, 'blob:null/none'); else held.push(() => own.set!.call(this, url));
    } });
    (window as unknown as { __photosGo: () => number }).__photosGo = () => { const n = held.length; for (const go of held.splice(0)) go(); return n; };
}, fail);
/** What the picture writes and how often it is wiped whole, from now on. */
const drawingsNoted = (page: Page): Promise<void> => page.evaluate(() => {
    const w = window as unknown as { __said: string[]; __whole: number }, P = CanvasRenderingContext2D.prototype, text = P.fillText, clear = P.clearRect;
    w.__said = [];
    w.__whole = 0;
    P.fillText = function (...a) { if (this.canvas.classList.contains('cards-picture')) w.__said.push(a[0]); text.apply(this, a); };
    P.clearRect = function (...a) { if (this.canvas.classList.contains('cards-picture') && a[2] === this.canvas.width) w.__whole++; clear.apply(this, a); };
});
const noted = (page: Page) => page.evaluate(() => { const w = window as unknown as { __said: string[]; __whole: number }; return { said: w.__said.splice(0), whole: w.__whole }; });

test.describe('the photos in the picture of many cards', () => {
    test('they are there again after a way there and back', async ({ page }) => {
        await pictureAt(page, 0.5);
        const people = await everyonePhotographed(page);
        await expect.poll(() => greenPoints(page)).toBeGreaterThan(people * 50);
        const before = await settledGreen(page);
        await thereAndBack(page);
        await expect.poll(() => greenPoints(page)).toBe(before);
    });

    test('until they are read the initials stand there, then only their heads are drawn again', async ({ page }) => {
        await pictureAt(page, 0.5);
        await everyonePhotographed(page);
        await expect.poll(() => greenPoints(page)).toBeGreaterThan(0);
        const before = await settledGreen(page);
        await thereAndBack(page, async () => { await photosHeld(page); await drawingsNoted(page); });
        expect(await settledGreen(page)).toBe(0);
        const waiting = await noted(page);
        expect(waiting.said.filter(t => /^\p{Lu}{1,2}$/u.test(t)).length).toBeGreaterThan(5);
        const hash = await pictureHash(page);
        expect(await page.evaluate(() => (window as unknown as { __photosGo: () => number }).__photosGo())).toBeGreaterThan(5);
        await expect.poll(() => greenPoints(page)).toBe(before);
        expect((await noted(page)).whole).toBe(waiting.whole);
        // The heads alone: drawn whole it is the same to the point.
        const parts = await pictureHash(page);
        expect(parts).not.toBe(hash);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await page.evaluate(() => { (window.Strom.TreeRenderer as any).pictureStale(); });
        await allDrawn(page);
        await expect.poll(async () => (await noted(page)).whole).toBeGreaterThan(waiting.whole);
        expect(await pictureHash(page)).toBe(parts);
    });

    test('those that cannot be read leave the initials, and come the next time', async ({ page }) => {
        await pictureAt(page, 0.5);
        await everyonePhotographed(page);
        await expect.poll(() => greenPoints(page)).toBeGreaterThan(0);
        const before = await settledGreen(page);
        await page.evaluate(() => { (window as unknown as { __src: PropertyDescriptor }).__src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src')!; });
        await thereAndBack(page, async () => { await photosHeld(page, true); await drawingsNoted(page); });
        expect(await settledGreen(page)).toBe(0);
        expect((await noted(page)).said.filter(t => /^\p{Lu}{1,2}$/u.test(t)).length).toBeGreaterThan(5);
        await page.evaluate(() => { Object.defineProperty(HTMLImageElement.prototype, 'src', (window as unknown as { __src: PropertyDescriptor }).__src); });
        await thereAndBack(page);
        await expect.poll(() => greenPoints(page)).toBe(before);
    });
});

test.describe('the photos in the picture of many cards on a phone', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test('their addresses let go of the memory: there again after a way there and back', async ({ page }) => {
        await pictureAt(page, 0.3);
        const people = await everyonePhotographed(page);
        expect(people).toBeGreaterThan(3);
        await expect.poll(() => greenPoints(page)).toBeGreaterThan(0);
        const before = await settledGreen(page);
        await page.evaluate(() => { window.Strom.Images.setImageCacheLimits(1, 1); window.Strom.Images.releaseImageUrls(); });
        await thereAndBack(page);
        await expect.poll(() => greenPoints(page)).toBe(before);
        expect(await page.evaluate(() => window.Strom.Images.imageCacheStats().count)).toBeLessThanOrEqual(people);
    });
});

test.describe('a large tree seen from far on a phone', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    test('a tap opens the menu of the person under it', async ({ page }) => {
        await farView(page);
        expect((await inView(page)).inDom).toBeLessThanOrEqual(5);
        const a = await someoneFar(page);
        await page.touchscreen.tap(a.x, a.y);
        await expect(page.locator('.bottom-sheet-person').filter({ hasText: a.name })).toBeVisible();
    });
});

test.describe('a tree of more than three thousand cards', () => {
    /** The children of a couple and how many of them the screen shows. */
    const childrenOf = (page: Page, id: string) => page.evaluate(id => {
        const { DataManager } = window.Strom, kids = DataManager.getPerson(id as never)!.childIds as string[];
        return { kids, seen: kids.filter(k => { const r = document.querySelector(`#tree-canvas > .person-card[data-id="${k}"]`)?.getBoundingClientRect(); return !!r && r.right > 0 && r.left < innerWidth; }).length };
    }, id);

    for (const width of [1440, 390]) {
        test(`a couple whose children are out of the view says which way they are (${width})`, async ({ page }) => {
            await page.setViewportSize({ width, height: 844 });
            await wholeLargeTree(page, CHILDREN_OF_THOUSANDS);
            expect((await childrenOf(page, 'p0')).seen).toBe(0);
            const signs = page.locator('#tree-canvas > .children-sign');
            await expect(signs).toHaveCount(2);
            await expect(signs).toHaveText(['▸3 children', '3 children▸']);
            await expect(signs.first()).toHaveAccessibleName(/Move the view to the children of Zkusmo1 Zvonek.*: 3 children \(Zkusmo/);
            for (const s of await signs.all()) await expect(s).toBeInViewport({ ratio: 1 });
            await signs.last().click();
            await expect.poll(async () => (await childrenOf(page, 'p0')).seen).toBeGreaterThan(0);
            await expect(page.locator('.context-menu')).toHaveCount(0);
        });
    }

    test('the sign by the keyboard: the focus goes with the view; from far there is none', async ({ page }) => {
        await wholeLargeTree(page, CHILDREN_OF_THOUSANDS);
        const sign = page.locator('#tree-canvas > .children-sign').first();
        await sign.focus();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await childrenOf(page, 'p0')).seen).toBeGreaterThan(0);
        const at = await page.evaluate(() => document.activeElement?.closest<HTMLElement>('.person-card')?.dataset.id);
        expect((await childrenOf(page, 'p0')).kids).toContain(at);
        await page.evaluate(() => window.Strom.ZoomPan.fitToScreen());
        await expect(page.locator('#tree-canvas > .children-sign')).toHaveCount(0);
    });

    test('Tab goes from the card of the couple to its signs, also when the card was away meanwhile', async ({ page }) => {
        await wholeLargeTree(page, CHILDREN_OF_THOUSANDS);
        /** What Tab reaches from the card on, up to the next card. */
        const order = () => page.evaluate(() => {
            const at: string[] = [];
            for (let el = document.querySelector('#tree-canvas > .person-card[data-id="p0"]')?.nextElementSibling; el && at.length < 3; el = el.nextElementSibling) at.push(el.className.split(' ').slice(0, 2).join(' '));
            return at;
        });
        await expect.poll(async () => (await order()).slice(0, 2)).toEqual(['children-sign is-left', 'children-sign is-right']);
        expect((await order())[2]).toMatch(/^person-card/);
        const card = page.locator('#tree-canvas > .person-card[data-id="p0"]');
        await card.focus();
        // The card's own buttons come first, then the sign, before any other card.
        for (let i = 0; i < 15; i++) {
            await page.keyboard.press('Tab');
            const on = await page.evaluate(() => document.activeElement?.closest<HTMLElement>('.children-sign, .person-card')?.dataset.id ?? 'sign');
            if (on === 'sign') break;
            expect(on).toBe('p0');
        }
        await expect(page.locator('#tree-canvas > .children-sign').first()).toBeFocused();
        await page.keyboard.press('Enter');
        await expect.poll(async () => (await childrenOf(page, 'p0')).seen).toBeGreaterThan(0);
        await page.evaluate(() => window.Strom.ZoomPan.centerOnPerson('p0' as never));
        await expect.poll(async () => (await order()).slice(0, 2)).toEqual(['children-sign is-left', 'children-sign is-right']);
    });

    test('a line between relatives many screens apart is not drawn: the cards lead to each other', async ({ page }) => {
        await largeTree(page, false, CHILDREN_OF_THOUSANDS);
        // A wife in the first branch is a daughter of a couple in the last one.
        const { wife, parents } = await page.evaluate(async () => {
            const { DataManager, TreeRenderer } = window.Strom;
            const data = JSON.parse(JSON.stringify(DataManager.getData()));
            const P = data.persons, kids = (id: string): string[] => P[id].childIds, wifeOf = (id: string): string => data.partnerships[P[id].partnerships[0]].person2Id;
            const near = kids(kids(kids('p0')[0])[0])[0], far = kids(kids('p0').at(-1)!).at(-1)!;
            const wife = wifeOf(near), parents = [far, wifeOf(far)];
            P[wife].parentIds = parents;
            for (const p of parents) P[p].childIds.push(wife);
            data.partnerships[P[far].partnerships[0]].childIds.push(wife);
            await DataManager.importAsNewTree({ ...data, defaultPersonId: 'p0' }, 'Zvonek 2');
            TreeRenderer.setFocusDepth(1, 9);
            await TreeRenderer.renderAsync();
            window.Strom.ZoomPan.centerOnPerson(wife as never);
            return { wife, parents };
        });
        await allDrawn(page);
        expect(await page.evaluate(() => window.Strom.TreeRenderer.getPosterLayout({ includeView: true }).omittedEdges.map(e => e.childId as string))).toContain(wife);
        const tab = page.locator(`#tree-canvas > .person-card[data-id="${wife}"] .branch-tab.line-link[data-action="jump-parents"]`);
        await expect(tab).toBeInViewport();
        await tab.click();
        await expect(page.locator(`#tree-canvas > .person-card[data-id="${parents[0]}"]`)).toBeInViewport();
        const back = page.locator(`#tree-canvas > .person-card[data-id="${parents[0]}"] .branch-tab.line-link[data-action="jump-child"]`);
        await expect(back).toBeInViewport();
        await back.click();
        await expect(page.locator(`#tree-canvas > .person-card[data-id="${wife}"]`)).toBeInViewport();
    });
});

test.describe('the sign of the children under a finger', () => {
    test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
    for (const scale of [0.56, 0.75, 1.2]) {
        test(`44 by 44 px at the zoom ${scale}, and the cards keep their taps`, async ({ page }) => {
            await wholeLargeTree(page, CHILDREN_OF_THOUSANDS);
            await page.evaluate(s => {
                const Z = window.Strom.ZoomPan;
                Z.zoomAroundWorldPoint(0, 0, s, 0, t => t);
                Z.centerOnPerson('p0' as never);
            }, scale);
            await expect(page.locator('#tree-canvas > .children-sign')).toHaveCount(2);
            await expect.poll(() => page.evaluate(() => window.Strom.ZoomPan.getTransform().scale)).toBeCloseTo(scale, 2);
            const reach = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tree-canvas > .children-sign')].map(sign => {
                const r = sign.getBoundingClientRect(), hit = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.children-sign') === sign;
                const x = r.x + r.width / 2, y = r.y + r.height / 2;
                let left = x, right = x, top = y, bottom = y;
                while (hit(left - 0.5, y)) left -= 0.5;
                while (hit(right + 0.5, y)) right += 0.5;
                while (hit(x, top - 0.5)) top -= 0.5;
                while (hit(x, bottom + 0.5)) bottom += 0.5;
                // Every card on the screen takes a tap along its bottom and top edge.
                const covered = [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].filter(c => {
                    const b = c.getBoundingClientRect();
                    return [b.top + 1, b.bottom - 1].some(cy => Array.from({ length: 20 }, (_, i) => b.left + (i + 0.5) * b.width / 20).some(cx => hit(cx, cy)));
                }).map(c => c.dataset.id);
                return { width: right - left, height: bottom - top, covered, looks: Math.round(sign.offsetHeight) };
            }));
            for (const r of reach) {
                expect(r.width).toBeGreaterThanOrEqual(43.5);
                expect(r.height).toBeGreaterThanOrEqual(43.5);
                expect(r.covered).toEqual([]);
                expect(r.looks).toBe(20);
            }
            // A real tap on the card's last pixel above the sign is the card's, one in the gap under it the sign's.
            const edge = await page.evaluate(() => {
                const w = window as unknown as { __tapped: string[] };
                w.__tapped = [];
                document.addEventListener('click', e => {
                    e.stopPropagation();
                    w.__tapped.push((e.target as Element).closest('.children-sign, .person-card')?.classList[0] ?? '');
                }, true);
                const sign = document.querySelector('#tree-canvas > .children-sign.is-left')!.getBoundingClientRect();
                return { x: sign.x + sign.width / 2, y: document.querySelector('#tree-canvas > .person-card[data-id="p0"]')!.getBoundingClientRect().bottom };
            });
            const tapped = () => page.evaluate(() => (window as unknown as { __tapped: string[] }).__tapped);
            await page.touchscreen.tap(edge.x, edge.y - 1);
            await expect.poll(tapped).toEqual(['person-card']);
            await page.touchscreen.tap(edge.x, edge.y + 2);
            await expect.poll(tapped).toEqual(['person-card', 'children-sign']);
        });
    }
});
