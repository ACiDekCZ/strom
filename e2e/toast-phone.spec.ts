import { test, expect, Page, Locator } from '@playwright/test';
import { openApp } from './helpers.js';

/**
 * Message toasts on a phone (017 j): as wide as the phone allows (16px
 * gutters; held sideways, the room beside the side bar up to 420px), never
 * only the half right of their centre; a long sentence wraps; they cover
 * none of the floating buttons (back / forward, the zoom stack, the bar).
 * The desktop toast is as before.
 */

const LONG = 'Not sent. This copy of the tree does not have the research numbers for its people yet, so it would arrive there as a second family tree.';

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The sample tree focused on a person (a way back); the page on Playwright's clock (it ticks as ever). */
async function sampleWithBack(page: Page): Promise<void> {
    await page.clock.install();
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(page.locator('#toolbar-focus-name')).not.toHaveText('');
    await page.evaluate(() => {
        const S = window.Strom;
        const ids = Object.keys(S.DataManager.getData().persons);
        S.TreeRenderer.setFocus(ids[5] as never);
    });
    await expect(page.locator('#focus-back-btn')).toBeVisible();
}

/** A toast that stays, with an action and its ×, slid in. */
async function longToast(page: Page, text = LONG): Promise<Locator> {
    await page.evaluate((t) => window.Strom.UI.showToast(t, Infinity, { closable: true, action: { label: 'Load the version', run: () => undefined } }), text);
    const toast = page.locator('.toast.show');
    await expect(toast).toBeVisible();
    // Measured once it has slid in.
    await expect.poll(() => toast.evaluate(e => getComputedStyle(e).transform)).toMatch(/, 0\)$|^none$/);
    return toast;
}

/** None of the floating buttons and bars under the toast, nothing inside it wider than it. */
async function coversNothing(page: Page, toast: Locator): Promise<void> {
    const t = (await toast.boundingBox())!;
    for (const sel of ['#focus-back-btn', '#focus-forward-btn', '.zoom-controls button', '#bottom-bar']) {
        for (const el of await page.locator(sel).all()) {
            if (!await el.isVisible()) continue;
            const b = (await el.boundingBox())!;
            expect(overlaps(t, b), `${sel} under the toast`).toBe(false);
        }
    }
    expect(await toast.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
}

/** Every frame of a toast's slide in and out, measured against the shown elements under it. */
async function crossings(page: Page, selectors: string[], atLeast: number): Promise<string[]> {
    return page.evaluate(async ({ t, selectors, atLeast }) => {
        const under = selectors
            .map(s => document.querySelector(s) as HTMLElement | null)
            .filter((e): e is HTMLElement => !!e && e.checkVisibility())
            .map(e => e.getBoundingClientRect());
        if (under.length < atLeast) return [`${under.length} elements shown`];
        const hits: string[] = [];
        const frames = async (ms: number): Promise<void> => {
            const end = performance.now() + ms;
            while (performance.now() < end) {
                await new Promise(r => requestAnimationFrame(r));
                const el = document.querySelector('.toast');
                if (!el) continue;
                const r = el.getBoundingClientRect();
                for (const b of under) {
                    if (r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom) hits.push(`${Math.round(r.top)}–${Math.round(r.bottom)} over ${Math.round(b.top)}`);
                }
            }
        };
        window.Strom.UI.showToast(t, 500);
        await frames(1200);
        return hits;
    }, { t: LONG, selectors, atLeast });
}

/** The action whole on one line under the sentence, the × beside the sentence. */
async function actionWhole(toast: Locator): Promise<void> {
    const a = (await toast.locator('.toast-action').boundingBox())!;
    const x = (await toast.locator('.toast-close').boundingBox())!;
    expect(a.height).toBeLessThan(30);
    expect(a.y).toBeGreaterThan(x.y + x.height);
}

test.describe('phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('390: a long toast takes the width between 16px gutters, wraps, covers no button', async ({ page }) => {
        await sampleWithBack(page);
        const toast = await longToast(page);
        const t = (await toast.boundingBox())!;
        expect(Math.round(t.x)).toBe(16);
        expect(Math.round(t.width)).toBe(390 - 32);
        // Wrapped onto several lines (one line is about 20px).
        expect(t.height).toBeGreaterThan(60);
        await actionWhole(toast);
        await coversNothing(page, toast);
    });

    test('390: coming and going, the toast never slides across back / forward or the bar', async ({ page }) => {
        await sampleWithBack(page);
        // Back and the bar at least (forward only once there is a way forward).
        expect(await crossings(page, ['#focus-back-btn', '#focus-forward-btn', '#bottom-bar'], 2)).toEqual([]);
    });

    test('390: a short toast stays as wide as its text, centred', async ({ page }) => {
        await openApp(page);
        await page.evaluate(() => window.Strom.UI.showToast('Saved', 6000));
        const toast = page.locator('.toast.show');
        await expect(toast).toBeVisible();
        const t = (await toast.boundingBox())!;
        expect(t.width).toBeLessThan(150);
        expect(Math.abs(t.x + t.width / 2 - 195)).toBeLessThan(2);
    });
});

test.describe('a window as narrow as a phone, with a mouse', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('390: ＋ and − stay in the zoom stack, the toast leaves them their column', async ({ page }) => {
        await sampleWithBack(page);
        await expect(page.locator('.zoom-controls button').first()).toBeVisible();
        const toast = await longToast(page);
        const t = (await toast.boundingBox())!;
        expect(Math.round(t.x)).toBe(16);
        await actionWhole(toast);
        await coversNothing(page, toast);
    });
});

test.describe('phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('844 × 390: the room beside the side bar up to 420px, covering no button', async ({ page }) => {
        await sampleWithBack(page);
        const toast = await longToast(page);
        const t = (await toast.boundingBox())!;
        expect(Math.round(t.width)).toBe(420);
        const bar = (await page.locator('#bottom-bar').boundingBox())!;
        expect(t.x).toBeGreaterThanOrEqual(bar.x + bar.width);
        expect(t.x + t.width).toBeLessThanOrEqual(844);
        await actionWhole(toast);
        await coversNothing(page, toast);
    });
});

test.describe('tablet', () => {
    test.use({ viewport: { width: 1024, height: 768 } });

    test('1024: coming and going, the toast never slides across the bottom bar', async ({ page }) => {
        await sampleWithBack(page);
        expect(await crossings(page, ['#bottom-bar'], 1)).toEqual([]);
    });
});

test.describe('desktop', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('1440: the toast as before (at most the half right of its centre)', async ({ page }) => {
        await openApp(page);
        const toast = await longToast(page, LONG + ' ' + LONG);
        const t = (await toast.boundingBox())!;
        expect(t.width).toBeLessThanOrEqual(720);
        expect(Math.abs(t.x + t.width / 2 - 720)).toBeLessThan(2);
        expect(await toast.evaluate(e => getComputedStyle(e).paddingLeft)).toBe('24px');
    });
});

/**
 * The tour offer after the sample tree and a long toast with an action (both bottom-centre, the offer
 * above): the offer steps aside while the toast shows, so the toast's action is the one under a tap
 * at its centre; once the toast is gone the offer is back.
 */
async function offerAndToast(page: Page): Promise<void> {
    // The tour is hidden in the app for now; turned on here to keep the offer's place tested.
    await page.addInitScript(() => { (globalThis as { __STROM_TOUR?: boolean }).__STROM_TOUR = true; });
    // The sample tree's hint (3 s, the offer stepped aside under it) runs on Playwright's clock.
    await page.clock.install();
    await openApp(page, { tourOffer: true });
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await page.clock.runFor(3500);
    const offer = page.locator('.tour-offer');
    await expect(offer).toBeVisible();
    const toast = await longToast(page);
    const action = toast.locator('.toast-action');
    await expect.poll(() => action.evaluate((a) => {
        const r = a.getBoundingClientRect();
        return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === a;
    })).toBe(true);
    // Nothing of the offer over the toast (it may stay only where it leaves the toast free).
    await expect.poll(async () => {
        if (!await offer.isVisible()) return false;
        return overlaps((await offer.boundingBox())!, (await toast.boundingBox())!);
    }).toBe(false);
    await toast.locator('.toast-close').click();
    await expect(page.locator('.toast')).toHaveCount(0);
    await expect(offer).toBeVisible();
    await expect(offer.locator('.tour-offer-btn')).toBeEnabled();
    await offer.locator('.tour-offer-btn').click();
    await expect(page.locator('#tour-overlay')).toHaveClass(/active/);
}

test.describe('tour offer and a toast, phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    test('390 touch: the tour offer leaves the toast and its action free', async ({ page }) => { await offerAndToast(page); });
});

test.describe('tour offer and a toast, phone-narrow window with a mouse', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('390 mouse: the tour offer leaves the toast and its action free', async ({ page }) => { await offerAndToast(page); });
});

test.describe('tour offer and a toast, tablet', () => {
    test.use({ viewport: { width: 1024, height: 768 } });
    test('1024: the tour offer leaves the toast and its action free', async ({ page }) => { await offerAndToast(page); });
});

test.describe('tour offer and a toast, desktop', () => {
    test.use({ viewport: { width: 1440, height: 900 } });
    test('1440: the tour offer leaves the toast and its action free', async ({ page }) => { await offerAndToast(page); });
});

/**
 * Clear of the floating controls (round 7 §55): the undo pill and a message at its place (carrying
 * its "Undo") stand between ↩ / ↪ and the zoom stack's ⛶, 8px from each, never over them; a
 * message's actions are one group that wraps whole to the next line, a separator only between two
 * of them (none at a line's end, none before the first).
 */
const DE_LONG = 'Gespeichert: die Änderungen gehen mit der nächsten Kopie hinaus';

/**
 * The pill, then (its 3 s over) a message with an action at its place carrying its "Undo". The 3 s
 * run on Playwright's clock (installed by `sampleWithBack`).
 */
async function pillThenMessage(page: Page, text: string, action: string): Promise<{ pill: Box; msg: Locator }> {
    // The sample tree's message put away: the pill at its own place, low in the row of ↩ and ⛶
    await page.evaluate(() => document.querySelectorAll('body > .toast').forEach(t => t.remove()));
    await expect(page.locator('body > .toast')).toHaveCount(0);
    await page.evaluate(() => window.Strom.UI.showUndoToast('deleting Ann Berg'));
    const pillEl = page.locator('body > .undo-toast.show');
    await expect(pillEl).toBeVisible();
    await expect(pillEl).not.toHaveClass(/at-message-toast/);
    await expect.poll(() => pillEl.evaluate(e => e.getAnimations().length)).toBe(0);
    const pill = (await pillEl.boundingBox())!;
    await page.evaluate(([t, a]) => window.Strom.UI.showToast(t, 10000, { action: { label: a, run: () => undefined } }), [text, action] as const);
    await page.clock.runFor(3000);
    const msg = page.locator('body > .toast.show');
    await expect(msg).toBeVisible({ timeout: 5000 });
    await expect(msg.locator('.undo-toast-btn')).toBeVisible();
    await expect.poll(() => msg.evaluate(e => e.getAnimations().length)).toBe(0);
    return { pill, msg };
}

/** The box between ↩ / ↪ and ⛶, 8px from each where they show in its row; how many are in its row. */
async function clearOfControls(page: Page, box: Box, what: string): Promise<number> {
    let inRow = 0;
    for (const sel of ['#focus-back-btn', '#focus-forward-btn', '.zoom-controls > button']) {
        for (const el of await page.locator(sel).all()) {
            if (!await el.isVisible()) continue;
            const b = (await el.boundingBox())!;
            if (b.y >= box.y + box.height || box.y >= b.y + b.height) continue;
            inRow++;
            if (b.x + b.width / 2 < box.x + box.width / 2) expect(box.x, `${what} 8px right of ${sel}`).toBeGreaterThanOrEqual(b.x + b.width + 8 - 0.5);
            else expect(box.x + box.width, `${what} 8px left of ${sel}`).toBeLessThanOrEqual(b.x - 8 + 0.5);
        }
    }
    return inRow;
}

/** The message's actions in one group on one line, its first shown item a button. */
async function actionsWhole(msg: Locator, count: number): Promise<void> {
    const group = msg.locator(':scope > .toast-actions');
    await expect(group).toHaveCount(1);
    const items = await group.evaluate(g => [...g.children].filter(c => (c as HTMLElement).checkVisibility())
        .map(c => { const r = c.getBoundingClientRect(); return { tag: c.tagName, mid: r.top + r.height / 2 }; }));
    expect(items.filter(i => i.tag === 'BUTTON')).toHaveLength(count);
    expect(items[0].tag).toBe('BUTTON');
    expect(items[items.length - 1].tag).toBe('BUTTON');
    for (const i of items) expect(Math.abs(i.mid - items[0].mid)).toBeLessThanOrEqual(2);
}

test.describe('clear of the floating controls, phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('390: the undo pill and a message at its place stand between ↩ and ⛶, 8px from each (round 7 §55)', async ({ page }) => {
        await sampleWithBack(page);
        const { pill, msg } = await pillThenMessage(page, 'Saved: the changes go out with the next copy', 'Open');
        // Both in the row of ↩ and ⛶
        expect(await clearOfControls(page, pill, 'the pill')).toBe(2);
        expect(await clearOfControls(page, (await msg.boundingBox())!, 'the message')).toBe(2);
        await actionsWhole(msg, 2);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
});

test.describe('clear of the floating controls, phone held sideways (de)', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('844 × 390 de: the actions wrap whole to the next line, no separator at its end; clear of ↩ and ⛶ (round 7 §55)', async ({ page }) => {
        await sampleWithBack(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de'));
        const { pill, msg } = await pillThenMessage(page, DE_LONG, 'Öffnen');
        await clearOfControls(page, pill, 'the pill');
        const m = (await msg.boundingBox())!;
        await clearOfControls(page, m, 'the message');
        // Two lines: the sentence, then the group of both actions under it
        expect(m.height).toBeGreaterThan(50);
        await actionsWhole(msg, 2);
        expect(await msg.evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    });
});

/**
 * The undo pill's sentence is never cut (prod 3.16 finding 1): after a message has gone, the pill stands
 * at its own place, between ↩ and ⛶ where its sentence fits there (round 7 §55); a longer sentence (a
 * person's edit with the name and year) stands above them at the phone's width, whole, covering no button.
 */
async function pillAfterClosedMessage(page: Page): Promise<Locator> {
    await page.evaluate(() => document.querySelectorAll('body > .toast').forEach(t => t.remove()));
    const toast = await longToast(page);
    await toast.locator('.toast-close').click();
    await expect(page.locator('body > .toast')).toHaveCount(0);
    return page.locator('body > .undo-toast.show');
}

async function settled(pill: Locator): Promise<Box> {
    await expect(pill).toBeVisible();
    await expect.poll(() => pill.evaluate(e => e.getAnimations().length)).toBe(0);
    return (await pill.boundingBox())!;
}

test.describe('the undo pill whole, phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    for (const lang of ['cs', 'de'] as const) {
        test(`390 ${lang}: after a closed message, a person's edit names the person whole, covering no button`, async ({ page }) => {
            await sampleWithBack(page);
            await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
            const pill = await pillAfterClosedMessage(page);
            const name = await page.evaluate(() => {
                const DM = window.Strom.DataManager;
                const p = DM.getAllPersons()[5];
                DM.updatePerson(p.id, { notes: 'x' });
                return p.firstName;
            });
            await settled(pill);
            await expect(pill).not.toHaveClass(/at-message-toast|at-focus-toast/);
            const msg = pill.locator('.undo-toast-msg');
            await expect(msg).toContainText(name);
            // The whole sentence: nothing hidden behind "…"
            expect(await msg.evaluate(e => e.scrollWidth <= e.clientWidth && e.scrollHeight <= e.clientHeight + 1)).toBe(true);
            await coversNothing(page, pill);
        });
    }

    test('390: a sentence that fits stays between ↩ and ⛶ (round 7 §55)', async ({ page }) => {
        await sampleWithBack(page);
        const pill = await pillAfterClosedMessage(page);
        await page.evaluate(() => window.Strom.UI.showUndoToast('editing Ann'));
        const box = await settled(pill);
        expect(await clearOfControls(page, box, 'the pill')).toBe(2);
        expect(await pill.locator('.undo-toast-msg').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true);
    });
});

/**
 * Every shape a message toast takes: title × sentence × 0/1/2 actions × ×, at the bottom and (a phone's map) at the
 * top. A title with its sentence and an action but no × had the sentence a letter a line, the toast over 1,000 px
 * high and its action over the top of the screen.
 */
test.describe('every shape of a message toast', () => {
    for (const touch of [false, true]) {
        test.describe(touch ? 'touch' : 'mouse', () => {
            test.use({ hasTouch: touch });
            for (const width of [320, 390, 640, 641]) {
                test(`${width} px: no higher than a third of the screen, the words at least half of it wide, every action on the screen`, async ({ page }) => {
                    await page.setViewportSize({ width, height: 844 });
                    await openApp(page);
                    const bad = await page.evaluate(() => {
                        const out: string[] = [];
                        let shapes = 0;
                        const noop = (): void => undefined;
                        for (const top of [false, true]) {
                            document.body.classList.toggle('map-view', top);
                            for (const title of ['Přijato 3 místa z výzkumu', undefined])
                                for (const text of ['Přeskočeno: 1, mezitím se ve výzkumu změnilo a čeká na nové rozhodnutí.', ''])
                                    for (const acts of [0, 1, 2])
                                        for (const closable of [false, true]) {
                                            if (!title && !text) continue;
                                            document.querySelectorAll('body > .toast').forEach(e => e.remove());
                                            window.Strom.UI.showToast(text, Infinity, {
                                                title, closable, kind: top ? 'map-path-back' : undefined,
                                                action: acts > 0 ? { label: 'Zpět', run: noop } : undefined,
                                                more: acts > 1 ? { label: 'Zobrazit místa', run: noop } : undefined,
                                            });
                                            const name = `${top ? 'top' : 'bottom'} ${title ? 'title ' : ''}${text ? 'sentence ' : ''}${acts} actions${closable ? ' ×' : ''}`;
                                            const t = document.querySelector<HTMLElement>('body > .toast');
                                            if (!t) { out.push(`${name}: not shown`); continue; }
                                            shapes++;
                                            t.style.transition = 'none';
                                            t.classList.add('show');
                                            const box = t.getBoundingClientRect();
                                            const words = document.createRange();
                                            const body = t.querySelector('.toast-body');
                                            if (body) words.selectNode(body);
                                            else words.selectNode([...t.childNodes].find(n => n.nodeType === Node.TEXT_NODE)!);
                                            const w = words.getBoundingClientRect().width;
                                            if (box.height > innerHeight / 3) out.push(`${name}: ${Math.round(box.height)} px high`);
                                            // Words on one line are as wide as they are: only broken ones need the room.
                                            const lines = new Set([...words.getClientRects()].map(r => Math.round(r.top))).size;
                                            const nowrap = (title ? 1 : 0) + (text ? 1 : 0);
                                            const broken = body ? body.getBoundingClientRect().height > nowrap * 24 : lines > 1;
                                            if (broken && w < box.width / 2) out.push(`${name}: words ${Math.round(w)} of ${Math.round(box.width)} px`);
                                            if (t.scrollWidth > t.clientWidth) out.push(`${name}: wider than itself`);
                                            for (const b of t.querySelectorAll('button')) {
                                                const r = b.getBoundingClientRect();
                                                if (r.top < Math.max(0, box.top) || r.bottom > Math.min(innerHeight, box.bottom) || r.left < Math.max(0, box.left) || r.right > Math.min(innerWidth, box.right)) out.push(`${name}: ${b.textContent} outside`);
                                            }
                                        }
                        }
                        return { out, shapes };
                    });
                    expect(bad.out).toEqual([]);
                    expect(bad.shapes).toBe(36);
                });
            }
        });
    }
});

test.describe('the parts of a phone\'s message toast', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    const show = (page: Page, o: { text: string; title?: string; act?: string; closable?: boolean; top?: boolean; dark?: boolean }, shot: string) => page.evaluate(({ o }) => {
        document.querySelectorAll('body > .toast').forEach(e => e.remove());
        document.body.classList.toggle('map-view', !!o.top);
        window.Strom.UI.showToast(o.text, Infinity, { title: o.title, closable: o.closable, kind: o.top ? 'map-path-back' : undefined,
            action: o.act ? { label: o.act, run: () => undefined } : undefined });
        const t = document.querySelector<HTMLElement>('body > .toast')!;
        t.style.transition = 'none';
        t.classList.add('show');
        const box = t.getBoundingClientRect(), act = t.querySelector('.toast-action')?.getBoundingClientRect(), close = t.querySelector('.toast-close')?.getBoundingClientRect();
        const words = document.createRange(), body = t.querySelector('.toast-body');
        if (body) words.selectNodeContents(body); else words.selectNode(t.firstChild!);
        const label = document.createRange(), btn = t.querySelector('.toast-action');
        if (btn) label.selectNodeContents(btn);
        const w = words.getBoundingClientRect(), l = label.getBoundingClientRect();
        return { lines: new Set([...words.getClientRects()].map(r => Math.round(r.top))).size, height: box.height,
            actLeft: act ? act.left - w.left : 0, actUnder: act ? l.top >= w.bottom - 1 : false, actHeight: act?.height ?? 0,
            under: btn ? box.bottom - l.bottom : 0, closeRight: close ? box.right - close.right : 0 };
    }, { o }).then(async r => {
        if (process.env.STROM_SHOTS) await page.screenshot({ path: `${process.env.STROM_SHOTS}/hlaska-${shot}.png` });
        return r;
    });

    test('no empty strip under an action, its touch area stays 44 px', async ({ page }) => {
        await openApp(page);
        const r = await show(page, { title: 'Přijato 3 místa z výzkumu', text: 'Přeskočeno: 1, mezitím se ve výzkumu změnilo.', act: 'Zpět', closable: true }, 'akce-pod');
        expect(r.actUnder).toBe(true);
        expect(r.actHeight).toBeGreaterThanOrEqual(44);
        expect(r.under).toBeLessThanOrEqual(16);
    });

    test('a sentence alone: its action on a row of its own starts where the sentence does, a short one keeps it beside', async ({ page }) => {
        await openApp(page);
        const long = await show(page, { text: 'Přeskočeno: 1, mezitím se ve výzkumu změnilo a čeká na nové rozhodnutí.', act: 'Zobrazit místa' }, 'jen-veta');
        expect(long.actUnder).toBe(true);
        expect(Math.abs(long.actLeft)).toBeLessThanOrEqual(1);
        const short = await show(page, { text: 'Uloženo.', act: 'Zpět' }, 'kratka-veta');
        expect(short.actUnder).toBe(false);
    });

    test('at the top: the × at the edge beside a short title, a long German title with one action on two lines', async ({ page }) => {
        await openApp(page);
        const short = await show(page, { title: 'Hotovo', text: '', closable: true, top: true }, 'nahore-kratky');
        expect(short.closeRight).toBeLessThanOrEqual(12);
        const one = await show(page, { title: 'Hotovo', text: '', act: 'Zpět', closable: true, top: true }, 'nahore-kratky-akce');
        expect(one.actUnder).toBe(false);
        expect(one.closeRight).toBeLessThanOrEqual(12);
        const de = await show(page, { title: 'Die Vorfahrenlinie wird auf der Karte angezeigt', text: '', act: 'Zurück zur Personenseite', closable: true, top: true }, 'nahore-de');
        expect(de.lines).toBeLessThanOrEqual(2);
        expect(de.actUnder).toBe(true);
    });
});
