/**
 * The cards of a large tree drawn in parts (src/card-drawing.ts): at the end
 * the page is the same as drawn at once, and whatever reads the cards while
 * the rest still waits has the whole tree.
 *
 * "Meanwhile" is exact here: renderAsync() resolves before the first frame,
 * so what the same task does next finds all the cards but the focus waiting.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers.js';
import { allDrawn, drawAtOnce, largeTree, namesFitted, treeView } from './large-tree.js';
import { calibrationWorkload, machineFactor, normalizedMs } from '../src/__tests__/helpers/perf-budget';

const TOTAL = 682;
/** A person far from the focus. */
const FAR = 'p640';

const count = (page: Page) => page.locator('#tree-canvas > .person-card').count();

/** Draw again and do `act` while nearly all cards wait; how many stood before and right after it. */
function meanwhile(page: Page, act: string): Promise<{ before: number; after: number; value: unknown }> {
    return page.evaluate(async code => {
        const n = (): number => document.querySelectorAll('#tree-canvas > .person-card').length;
        await window.Strom.TreeRenderer.renderAsync();
        const before = n();
        const value = new Function('S', 'far', code)(window.Strom, 'p640') as unknown;
        return { before, after: n(), value };
    }, act);
}

/** The view now, and the same one drawn at once. */
async function expectAsAtOnce(page: Page): Promise<void> {
    await allDrawn(page);
    const parts = await treeView(page);
    expect(parts.cards).toHaveLength(TOTAL);
    await drawAtOnce(page);
    expect(await treeView(page)).toEqual(parts);
}

test.beforeEach(async ({ page }) => {
    await openApp(page);
    await largeTree(page);
    // All the generations (a tree just imported opens with fewer)
    await page.evaluate(async () => { window.Strom.TreeRenderer.setFocusDepth(0, 4); await window.Strom.TreeRenderer.renderAsync(); });
    await allDrawn(page);
    await namesFitted(page);
    expect(await count(page)).toBe(TOTAL);
});

test('drawn in parts: in the end the same page as drawn at once, content of every card included', async ({ page }) => {
    const sent: string[] = [];
    page.on('request', r => { if (!/^(data|blob):/.test(r.url())) sent.push(r.url()); });
    const html = () => page.evaluate(() => [...document.getElementById('tree-canvas')!.childNodes]
        .map(n => n.nodeType === 1 ? (n as HTMLElement).outerHTML.replace(/--spin-delay:[^;"]+|animation-delay:[^;"]+/g, '') : `#${n.nodeType} ${n.textContent!.trim()}`));
    const m = await meanwhile(page, '');
    expect(m.before).toBeLessThan(5);
    await allDrawn(page);
    const parts = await html();
    await drawAtOnce(page);
    await namesFitted(page);
    expect(await html()).toEqual(parts);
    expect(await count(page)).toBe(TOTAL);
    // Nothing of it leaves the page
    expect(sent).toEqual([]);
});

test('a small tree is drawn in one go, as ever', async ({ page }) => {
    await page.evaluate(async () => {
        const S = window.Strom;
        const all = S.DataManager.getData();
        const ids = ['p0', 'p1', 'p2'];
        const persons = Object.fromEntries(ids.map(id => [id, { ...all.persons[id as never] as object, childIds: [], partnerships: [], parentIds: [] }]));
        await S.DataManager.importAsNewTree({ persons, partnerships: {} } as never, 'Small');
    });
    const m = await meanwhile(page, '');
    expect(m.before).toBeGreaterThan(0);
    await allDrawn(page);
    expect(await count(page)).toBe(m.before);
});

test('the first frame has every card of the screen', async ({ page }) => {
    const missing = await page.evaluate(async () => {
        const S = window.Strom;
        await S.TreeRenderer.renderAsync();
        // The frame's own callbacks ran before this task
        await new Promise<void>(r => requestAnimationFrame(() => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); }));
        const box = document.getElementById('tree-container')!.getBoundingClientRect();
        const now = new Set([...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].map(c => c.dataset.id));
        await S.TreeRenderer.cardsDrawn();
        return [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].filter(c => {
            const r = c.getBoundingClientRect();
            return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom;
        }).filter(c => !now.has(c.dataset.id)).length;
    });
    expect(missing).toBe(0);
});

test.describe('while the cards still come', () => {
    test('a jump to a person: their card is there and in view', async ({ page }) => {
        const m = await meanwhile(page, 'S.ZoomPan.centerOnPerson(far); return !!document.querySelector(`.person-card[data-id="${far}"]`);');
        expect(m.before).toBeLessThan(5);
        expect(m.value).toBe(true);
        await expect(page.locator(`.person-card[data-id="${FAR}"]`)).toBeInViewport();
        await allDrawn(page);
        expect(await count(page)).toBe(TOTAL);
    });

    const marks: Array<[string, string, string]> = [
        ['search hits', "S.TreeRenderer.setHighlight(new Set(['p3', far]));", '.search-hit, .search-dim'],
        ['a selection', "S.TreeRenderer.setEvidenceHighlight(new Set(['p3', far]), null, true);", '.evidence-hit, .evidence-faint, .evidence-dim'],
        ['the way between two people', "S.TreeRenderer.highlightPath(['p3', far]);", '.path-highlight, .path-dimmed'],
        ['a family line', "S.TreeRenderer.setEvidenceHighlight(new Set(['p3']), new Set([far]));", '.evidence-hit, .evidence-faint, .evidence-dim'],
        ['the person chosen in another window', 'S.TreeRenderer.setWindowSelected(far);', '.window-selected'],
    ];
    for (const [name, act, sel] of marks) {
        test(`${name}: on every card, as marked after all is drawn`, async ({ page }) => {
            const classes = () => page.evaluate(s => [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')]
                .filter(c => c.matches(s)).map(c => `${c.dataset.id} ${[...c.classList].sort().join(' ')}`), sel);
            const m = await meanwhile(page, act);
            expect(m.before).toBeLessThan(5);
            await allDrawn(page);
            const parts = await classes();
            expect(parts.length).toBeGreaterThan(0);
            await page.evaluate(code => { new Function('S', 'far', code)(window.Strom, 'p640'); }, act);
            expect(await classes()).toEqual(parts);
        });
    }

    test('the keyboard: Tab finds the next card in the order of the page', async ({ page }) => {
        const m = await meanwhile(page, `
            const order = [...S.TreeRenderer.getPosterLayout({}).positions.keys()];
            const card = document.querySelector('#tree-canvas > .person-card');
            card.focus();
            const at = order.indexOf(card.dataset.id);
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
            return [at > 0 ? order[at - 1] : null, order[at + 1]].filter(Boolean)
                .every(id => document.querySelector('.person-card[data-id="' + id + '"]'));`);
        expect(m.before).toBeLessThan(5);
        expect(m.value).toBe(true);
        await expectAsAtOnce(page);
    });

    test('the research followed: its next version, and a mark drawn again, find the whole tree', async ({ page }) => {
        const m = await meanwhile(page, `S.TreeRenderer.refreshCardStatus(far);
            return !!document.querySelector('.person-card[data-id="' + far + '"]');`);
        expect(m.value).toBe(true);
        await page.evaluate(async () => {
            const S = window.Strom;
            await S.TreeRenderer.renderAsync();
            await S.TreeRenderer.renderLive(structuredClone(S.DataManager.getData()));
        });
        await expectAsAtOnce(page);
    });

    test('the browser prints: every card is on the paper', async ({ page }) => {
        const m = await meanwhile(page, "window.dispatchEvent(new Event('beforeprint'));");
        expect(m.before).toBeLessThan(5);
        expect(m.after).toBe(TOTAL);
    });

    test('the image and the overview map count every card', async ({ page }) => {
        const m = await meanwhile(page, 'return [S.TreeRenderer.getPosterLayout({}).positions.size, S.TreeRenderer.getCardWorldRects().length];');
        expect(m.before).toBeLessThan(5);
        expect(m.value).toEqual([TOTAL, TOTAL]);
    });

    test('a saved page carries all the people and none of the half-drawn tree', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const S = window.Strom;
            await S.TreeRenderer.renderAsync();
            const blob = await S.AppExporter.buildFocusAppBlob(S.DataManager.getData(), { treeName: 'Zvonek' });
            const text = await blob.text();
            const at = text.indexOf('id="tree-canvas"');
            return { canvas: text.slice(at, at + 400), people: new Set(text.match(/Zkusmo\d+/g)).size };
        });
        expect(r.canvas).not.toContain('person-card');
        expect(r.canvas.replace(/<!--(?=[^>]*[\p{L}])[\s\S]*?-->/gu, '')).not.toContain('<!---->');
        expect(r.people).toBe(TOTAL);
    });

    test('another person in the middle: nothing of the old drawing comes, each card once', async ({ page }) => {
        const m = await meanwhile(page, "void S.TreeRenderer.setFocus('p2');");
        expect(m.before).toBeLessThan(5);
        await page.waitForTimeout(50);
        await allDrawn(page);
        const parts = await treeView(page);
        const ids = parts.cards.map(c => c.split(' ')[0]);
        expect(new Set(ids).size).toBe(ids.length);
        await drawAtOnce(page);
        expect((await treeView(page)).cards).toEqual(parts.cards);
    });

    test('another tree in the middle: no card of the old one', async ({ page }) => {
        await page.evaluate(async () => {
            const S = window.Strom;
            await S.TreeRenderer.renderAsync();
            await S.DataManager.importAsNewTree({
                persons: { q1: { id: 'q1', firstName: 'Zkusmo', lastName: 'Druhy', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [] } },
                partnerships: {}, defaultPersonId: 'q1',
            } as never, 'Druhy');
        });
        await allDrawn(page);
        await page.waitForTimeout(300);
        expect(await page.locator('#tree-canvas > .person-card').evaluateAll(els => els.map(e => (e as HTMLElement).dataset.id))).toEqual(['q1']);
    });

    for (const [name, act] of [
        ['"Show all"', 'S.ZoomPan.fitToScreen();'],
        ['five steps of "−"', 'for (let i = 0; i < 5; i++) { S.ZoomPan.zoomOut(); await new Promise(f => setTimeout(f, 250)); }'],
    ] as const) {
        test(`${name}: the cards go on coming in batches of a fair size, no card is styled again with each`, async ({ page }) => {
            const r = await page.evaluate(async code => {
                const S = window.Strom;
                const canvas = document.getElementById('tree-canvas')!;
                const batches: number[] = [];
                let far = 0;
                const watch = new MutationObserver(all => {
                    const n = all.filter(x => x.type === 'childList').flatMap(x => [...x.addedNodes]).filter(x => x instanceof HTMLElement && x.classList.contains('person-card')).length;
                    if (n) batches.push(n);
                    far += all.filter(x => x.type === 'attributes' && x.target === canvas).length;
                });
                watch.observe(canvas, { childList: true, attributes: true, attributeFilter: ['class'] });
                await S.TreeRenderer.renderAsync();
                const AsyncFunction = (async () => { /* its constructor */ }).constructor as new (...a: string[]) => (S: unknown) => Promise<void>;
                await new AsyncFunction('S', code)(S);
                await S.TreeRenderer.cardsDrawn();
                await new Promise(f => setTimeout(f, 300));
                watch.disconnect();
                return { batches, far, scale: S.ZoomPan.getTransform().scale };
            }, act);
            expect(r.batches.reduce((a, b) => a + b, 0)).toBe(TOTAL);
            expect(r.batches.length).toBeLessThan(110);
            expect(r.scale).toBeLessThan(0.55);
            // The canvas changes its classes with the zoom only (a few writes a step), not with every batch.
            expect(r.far).toBeLessThanOrEqual(5 * 5);
            // The labels of the generations stand where the zoom put them: not compared.
            const parts = await treeView(page);
            await drawAtOnce(page);
            const whole = await treeView(page);
            expect([whole.cards, whole.lines]).toEqual([parts.cards, parts.lines]);
        });
    }

    test('far out, people with a status among them: the names and the rows beside the mark as drawn at once', async ({ page }) => {
        await page.evaluate(async () => {
            const S = window.Strom;
            const data = structuredClone(S.DataManager.getData());
            for (const [i, p] of Object.values(data.persons).entries()) {
                if (i % 3 === 0) p.sourceIds = ['s1' as never];
                if (i % 4 === 0) p.lastName = 'Zvonkoslavínská-Převelice';
            }
            data.sources = { s1: { id: 's1', title: 'Matrika' } } as never;
            await S.DataManager.importAsNewTree(data, 'Zvonek');
            S.TreeRenderer.setFocusDepth(0, 4);
            await S.TreeRenderer.renderAsync();
            await S.TreeRenderer.cardsDrawn();
            S.ZoomPan.restoreView(0.4, 0, 0);
        });
        const rows = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#tree-canvas > .person-card')].map(c =>
            `${c.dataset.id} ${c.className} ${[...c.querySelectorAll<HTMLElement>('.name, .name-surname, .birth-date')].map(n => `${n.className} ${n.style.cssText} ${n.offsetWidth}`).join('|')}`));
        await expect(page.locator('#tree-canvas')).toHaveClass(/zoom-far/);
        expect(await page.locator('.person-card.has-status').count()).toBeGreaterThan(100);
        await meanwhile(page, '');
        await allDrawn(page);
        const parts = await rows();
        expect(parts.join()).not.toContain('is-fitting');
        await drawAtOnce(page);
        await namesFitted(page);
        expect(await rows()).toEqual(parts);
        // As fitted at 100 %, too.
        await page.evaluate(async () => { window.Strom.ZoomPan.restoreView(1, 0, 0); await window.Strom.TreeRenderer.renderAsync(); });
        await allDrawn(page);
        const names = (all: string[]): string[] => all.map(r => r.replace(/ \d+(?=\||$)/g, ''));
        expect(names(await rows())).toEqual(names(parts));
    });

    test('a version of the research that comes meanwhile: the changed detail is marked on a card not drawn yet too', async ({ page }) => {
        const marked = await page.evaluate(async far => {
            const S = window.Strom;
            const seen = new Set<string>();
            const watch = new MutationObserver(() => { for (const f of document.querySelectorAll('.live-field')) seen.add(f.closest<HTMLElement>('.person-card')!.dataset.id!); });
            watch.observe(document.getElementById('tree-canvas')!, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
            await S.TreeRenderer.renderAsync();
            const waited = !document.querySelector(`.person-card[data-id="${far}"]`);
            const next = structuredClone(S.DataManager.getData());
            next.persons[far as never].firstName = 'Jinak';
            S.DataManager.replaceWithSourceData(S.TreeManager.getActiveTreeId()!, next);
            for (let i = 0; i < 60 && seen.size === 0; i++) await new Promise(f => setTimeout(f, 50));
            watch.disconnect();
            return { waited, seen: [...seen] };
        }, FAR);
        expect(marked).toEqual({ waited: true, seen: [FAR] });
    });

    test('a pan: what it brought on the screen comes before the rest, and the pan is kept', async ({ page }) => {
        const r = await page.evaluate(async () => {
            const S = window.Strom;
            await S.TreeRenderer.renderAsync();
            await new Promise(f => requestAnimationFrame(f));
            const pos = S.TreeRenderer.getPosterLayout({}).positions as Map<string, { x: number; y: number }>;
            const { scale } = S.ZoomPan.getTransform();
            const p = pos.get('p640')!;
            S.ZoomPan.restoreView(scale, p.x, p.y);
            const at = JSON.stringify(S.ZoomPan.getTransform());
            let waited = 0;
            while (!document.querySelector('.person-card[data-id="p640"]') && waited < 50) { waited++; await new Promise(f => requestAnimationFrame(f)); }
            const drawn = document.querySelectorAll('#tree-canvas > .person-card').length;
            await S.TreeRenderer.cardsDrawn();
            return { waited, drawn, kept: at === JSON.stringify(S.ZoomPan.getTransform()) };
        });
        expect(r.waited).toBeLessThan(5);
        expect(r.drawn).toBeLessThan(TOTAL);
        expect(r.kept).toBe(true);
    });
});

test('people who are in another tree too: nothing animates on the cards that come later, and one surface lies under them all till the end', async ({ page }) => {
    // A running animation makes WebKit go over every card of the page in every frame (renderer.ts hitGround).
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await largeTree(page, true);
    await largeTree(page, true);
    const r = await page.evaluate(async () => {
        const S = window.Strom;
        S.TreeRenderer.setFocusDepth(0, 4);
        await S.TreeRenderer.renderAsync();
        await S.TreeRenderer.cardsDrawn();
        const canvas = document.getElementById('tree-canvas')!;
        const cards = () => [...canvas.querySelectorAll<HTMLElement>(':scope > .person-card')];
        const animated = () => document.getAnimations().map(a => (a.effect as KeyframeEffect).target?.closest<HTMLElement>('.person-card')?.dataset.id).filter(id => id !== undefined);
        const batches: Array<{ ids: string[]; animated: string[]; ground: boolean }> = [];
        const watch = new MutationObserver(all => {
            const ids = all.flatMap(x => [...x.addedNodes]).filter((x): x is HTMLElement => x instanceof HTMLElement && x.classList.contains('person-card')).map(c => c.dataset.id!);
            if (ids.length) batches.push({ ids, animated: animated(), ground: canvas.firstElementChild!.className === 'hit-ground' });
        });
        await S.TreeRenderer.renderAsync();
        const first = new Set(cards().map(c => c.dataset.id!));
        const g = canvas.querySelector<HTMLElement>('.hit-ground')!.getBoundingClientRect();
        watch.observe(canvas, { childList: true });
        await S.TreeRenderer.cardsDrawn();
        await new Promise(f => setTimeout(f, 50));
        watch.disconnect();
        const out = cards().filter(c => { const b = c.getBoundingClientRect(); return b.left < g.left || b.top < g.top || b.right > g.right || b.bottom > g.bottom; }).length;
        await Promise.all(document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined)));
        return {
            focus: [...first], batches, out, left: canvas.querySelectorAll('.hit-ground').length, after: animated(),
            badges: cards().filter(c => c.querySelector('.cross-tree-badge')).length,
            faint: cards().filter(c => getComputedStyle(c.querySelector('.cross-tree-badge')!).opacity !== '1').length,
        };
    });
    expect(r.badges).toBe(TOTAL);
    expect(r.faint).toBe(0);
    expect(r.batches.length).toBeGreaterThan(3);
    // The first batch is the frame that is seen coming: its badges fade in. No later card animates.
    const seen = new Set([...r.focus, ...r.batches[0].ids]);
    expect(r.batches[0].animated.length).toBeGreaterThan(0);
    for (const b of r.batches) expect(b.animated.filter(id => !seen.has(id))).toEqual([]);
    expect(r.after).toEqual([]);
    // (the last batch ends with the surface gone)
    expect(r.batches.slice(0, -1).every(b => b.ground)).toBe(true);
    expect(r.out).toBe(0);
    expect(r.left).toBe(0);
});

test('a drawing replaced by another leaves no surface behind', async ({ page }) => {
    await page.evaluate(async () => {
        const S = window.Strom;
        await S.TreeRenderer.renderAsync();
        await S.TreeRenderer.renderAsync();
    });
    await page.evaluate(() => new Promise(f => setTimeout(f, 0)));
    expect(await page.locator('#tree-canvas > .hit-ground').count()).toBeLessThanOrEqual(1);
    await allDrawn(page);
    await expect(page.locator('#tree-canvas > .hit-ground')).toHaveCount(0);
});

test('a zoom step whose first frame began before the click stays between its two scales', async ({ page }) => {
    const r = await page.evaluate(async () => {
        const Z = window.Strom.ZoomPan;
        const from = Z.getTransform().scale;
        const seen: number[] = [];
        const frame = window.requestAnimationFrame;
        window.requestAnimationFrame = cb => frame.call(window, t => cb(t - 400));
        try {
            Z.zoomOut();
            for (let i = 0; i < 45; i++) { await new Promise(f => setTimeout(f, 20)); seen.push(Z.getTransform().scale); }
        } finally { window.requestAnimationFrame = frame; }
        return { from, max: Math.max(...seen), end: seen[seen.length - 1] };
    });
    expect(r.max).toBeLessThanOrEqual(r.from);
    expect(r.end).toBeLessThan(r.from);
});

/** rounds of the calibration and its best time on the reference machine at rest (e2e/timeline-scope.spec.ts, its script part). */
const CALIBRATION_ROUNDS = 16;
const CALIBRATION_REFERENCE_MS = 110;
/** The longest time the page may stand still while the cards come (spec 160 K1.2: 300 ms on a phone four times slower). */
const LONGEST_BLOCK_MS = 300 / 4;

test('the page never stands still for long while the cards come', async ({ page }) => {
    const runs: number[] = [];
    let report = '';
    for (let i = 0; i < 4; i++) {
        const r = await page.evaluate(async ([fn, rounds]) => {
            const calibrate = new Function(`return (${fn})`)() as (n: number) => number;
            const t0 = performance.now();
            calibrate(rounds as number);
            const cal = performance.now() - t0;
            await window.Strom.TreeRenderer.renderAsync();
            // The gap between two tasks of the page is how long one of them stood in the way
            let longest = 0, last = performance.now(), on = true;
            const c = new MessageChannel();
            c.port1.onmessage = () => {
                const now = performance.now();
                longest = Math.max(longest, now - last);
                last = now;
                if (on) c.port2.postMessage(0);
            };
            c.port2.postMessage(0);
            await window.Strom.TreeRenderer.cardsDrawn();
            on = false;
            return { cal, longest };
        }, [calibrationWorkload.toString(), CALIBRATION_ROUNDS] as const);
        runs.push(normalizedMs(r.longest, r.cal, CALIBRATION_REFERENCE_MS));
        report += ` ${r.longest.toFixed(0)} (cal ${r.cal.toFixed(0)}, ×${machineFactor(r.cal, CALIBRATION_REFERENCE_MS).toFixed(2)})`;
    }
    console.log(`[draw-in-parts] longest block:${report} ms, best ${Math.min(...runs).toFixed(0)} normalized of ${LONGEST_BLOCK_MS}`);
    expect(Math.min(...runs)).toBeLessThan(LONGEST_BLOCK_MS);
});
