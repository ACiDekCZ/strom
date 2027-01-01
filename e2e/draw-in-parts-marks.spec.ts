import { test, expect, type Page } from '@playwright/test';
import { allDrawn } from './large-tree.js';

/**
 * A large tree drawn in parts while the research works (spec 160): the
 * agent's arc and the veils of portraits on their way stand still until the
 * last card is there. Even one that runs, or is only paused, has WebKit go
 * over every card on the page in every frame (renderer.ts StillMarks). Then
 * they move, in one phase, whatever became of the drawing. A fake bridge whose
 * images never come; invented people.
 */

const UUID = '4d1f7a52-9c3e-4b60-8a17-5e2c9b7d3f08';
const BRIDGE = 'http://127.0.0.1:5996/3a5c7e9b1d2f4a6c8e0b2d4f6a8c0e1d';
const HEAD = '5e6f7a8b9c0d';
const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'if-none-match, content-type',
    'access-control-expose-headers': 'ETag, X-Strom-Head, X-Strom-Stale, X-Strom-Head-Now, X-Strom-Images',
};

/** Five generations, every fifth person with a portrait that only its hash tells. */
function ged(): { text: string; persons: number } {
    const people: string[] = [], families: string[] = [];
    let n = 0;
    const person = (sex: string, famc: string): number => {
        const i = n++;
        people[i] = [`0 @P${i}@ INDI`, `1 NAME Zkusmo${i} /Zvonek/`, `1 SEX ${sex}`, `1 REFN P${i}`, `1 FAMS @F@`, ...(famc ? [`1 FAMC ${famc}`] : []),
            ...(i % 5 === 1 ? ['1 OBJE', '2 FORM jpg', '2 _STROM_KIND photo', `2 FILE strom-image:${i.toString(16).padStart(64, '0')}`,
                '3 _MIME image/jpeg', '3 _WIDTH 40', '3 _HEIGHT 40', '3 _BYTES 900'] : [])].join('\n');
        return i;
    };
    const family = (id: number, depth: number): void => {
        const wife = person('F', ''), fam = `@F${id}@`;
        for (const p of [id, wife]) people[p] = people[p].replace('@F@', fam);
        const kids = depth === 0 ? [] : [0, 1, 2, 3].map(() => person('M', fam));
        families.push([`0 ${fam} FAM`, `1 HUSB @P${id}@`, `1 WIFE @P${wife}@`, ...kids.map(k => `1 CHIL @P${k}@`)].join('\n'));
        for (const k of kids) family(k, depth - 1);
    };
    family(person('M', ''), 4);
    return {
        persons: n,
        text: ['0 HEAD', '1 SOUR STROM_RESEARCH', '1 DATE 20 NOV 2026', `1 _STROM_TREE ${UUID}`, `1 _STROM_HEAD ${HEAD}`, '1 CHAR UTF-8', '1 NOTE Zvonek',
            ...people, ...families, '0 TRLR'].join('\n'),
    };
}

/** The tree followed, the agent at work on the first person, the portraits on their way for good. */
async function follow(page: Page): Promise<number> {
    const { text, persons } = ged();
    const status = JSON.stringify({
        tree: { id: UUID, name: 'Zvonek' }, head: HEAD, persons, waiting: [], queue: [],
        working: [{ who: 'agent', since: '2026-11-20T10:00:00Z', task: 'Matriky', person: 'P0' }],
        features: ['ged.stale', 'ged.etag', 'ged.imagesByHash'],
    });
    await page.route(`${BRIDGE}/**`, async route => {
        const req = route.request(), url = new URL(req.url());
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors, body: '' });
        if (url.pathname.endsWith('/status')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: status });
        if (url.pathname.endsWith('/events')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'text/event-stream' }, body: `event: hello\ndata: ${status}\n\n` });
        if (url.pathname.endsWith('/tree.ged')) {
            return route.fulfill({ status: 200, body: text, headers: { ...cors, etag: `"${HEAD}"`, 'x-strom-head': HEAD, 'content-type': 'text/plain; charset=utf-8',
                'x-strom-images': url.searchParams.get('images') === 'ref' ? 'ref' : 'data' } });
        }
        if (url.pathname.endsWith('/images')) return; // never answered
        return route.fulfill({ status: 404, headers: cors, body: '' });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect(page.locator('#live-panel')).toBeVisible();
    await page.evaluate(() => window.Strom.TreeRenderer.setFocusDepth(0, 4));
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.cardsDrawn().then(() => document.querySelectorAll('#tree-canvas > .person-card').length))).toBe(persons);
    await expect(page.locator('#tree-canvas .card-avatar-wrap .card-agent')).toHaveCount(1);
    return persons;
}

/** Every mark moves, all of a kind in one phase, and nothing is left of the drawing. */
async function marksMove(page: Page, veils = true): Promise<void> {
    await allDrawn(page);
    await expect(page.locator('#tree-canvas > .hit-ground, #tree-canvas .marks-still')).toHaveCount(0);
    const r = await page.evaluate(() => {
        const running = document.getAnimations().filter(a => a.playState === 'running' && (a.effect as KeyframeEffect).target?.closest('#tree-canvas > .person-card')) as CSSAnimation[];
        const phases = (name: string): number[] => running.filter(a => a.animationName === name).map(a => {
            const t = a.effect!.getComputedTiming();
            return (t.currentIteration! % 2) + t.progress!;
        });
        const veils = phases('img-wait');
        return {
            arcs: phases('agSpin').length, veils: veils.length, hosts: document.querySelectorAll('#tree-canvas > .person-card [data-img-state="loading"]').length,
            // (two pulses there and back: a place on the circle of 2)
            apart: Math.max(...veils.map(v => { const d = Math.abs(v - veils[0]); return Math.min(d, 2 - d); })),
        };
    });
    expect(r.arcs).toBeGreaterThan(0);
    expect(r.veils).toBe(r.hosts);
    if (!veils) return;
    expect(r.hosts).toBeGreaterThan(50);
    expect(r.apart).toBeLessThan(0.05);
}

test.beforeEach(async ({ page }) => { await page.emulateMedia({ reducedMotion: 'no-preference' }); });

test('the agent\'s arc and the veils stand still while the cards come, seen all the time, then move in one phase', async ({ page }) => {
    await follow(page);
    const r = await page.evaluate(async () => {
        const T = window.Strom.TreeRenderer, canvas = document.getElementById('tree-canvas')!;
        // An agent just done with a person: its check is part of the cards drawn now.
        const insert = canvas.insertBefore;
        canvas.insertBefore = function <N extends Node>(this: HTMLElement, node: N, at: Node | null): N {
            if (node instanceof HTMLElement && node.dataset.id && !canvas.querySelector('.card-done')) {
                node.insertAdjacentHTML('beforeend', '<span class="card-signal card-done" style="animation-delay:-500ms">✓</span>');
            }
            return insert.call(this, node, at) as N;
        };
        const moving: string[] = [];
        let batches = 0, unseen = 0;
        const look = (): void => {
            batches++;
            for (const a of document.getAnimations() as CSSAnimation[]) {
                if (a.animationName && (a.effect as KeyframeEffect).target?.closest('#tree-canvas > .person-card')) moving.push(`${a.animationName} ${a.playState}`);
            }
            const arc = canvas.querySelector<HTMLElement>('.card-avatar-wrap .card-agent');
            if (!arc || getComputedStyle(arc).display === 'none' || arc.offsetWidth === 0) unseen++;
        };
        await T.renderAsync();
        const began = performance.now();
        const watch = new MutationObserver(all => { if (all.some(x => [...x.addedNodes].some(n => (n as HTMLElement).classList?.contains('person-card')))) look(); });
        watch.observe(canvas, { childList: true });
        look();
        await T.cardsDrawn();
        watch.disconnect();
        const took = performance.now() - began;
        canvas.insertBefore = insert;
        while (canvas.querySelector('.marks-still')) await new Promise(f => setTimeout(f, 10));
        return { moving: [...new Set(moving)], batches, unseen, took, check: parseFloat(canvas.querySelector<HTMLElement>('.card-done')!.style.animationDelay) };
    });
    expect(r.batches).toBeGreaterThan(3);
    expect(r.moving).toEqual([]);
    expect(r.unseen).toBe(0);
    // The check goes on where its countdown is by now.
    expect(r.check).toBeLessThanOrEqual(-500 - Math.floor(r.took));
    await marksMove(page);
});

test('a drawing broken off leaves no mark standing: another one, "Show all", another view and tree and back', async ({ page }) => {
    await follow(page);
    const steps: Array<[string, () => Promise<void>]> = [
        ['drawn again', () => page.evaluate(async () => { await window.Strom.TreeRenderer.renderAsync(); await window.Strom.TreeRenderer.renderAsync(); })],
        ['show all', () => page.evaluate(async () => { await window.Strom.TreeRenderer.renderAsync(); window.Strom.ZoomPan.fitToScreen(); })],
        ['another view', () => page.evaluate(async () => {
            await window.Strom.TreeRenderer.renderAsync();
            window.Strom.UI.setDisplayViewMode('fan');
            await new Promise(f => setTimeout(f, 100));
            window.Strom.UI.setDisplayViewMode('family');
            await window.Strom.TreeRenderer.renderAsync();
        })],
        ['another tree', () => page.evaluate(async () => {
            const S = window.Strom, id = S.DataManager.getCurrentTreeId() as string;
            await S.TreeRenderer.renderAsync();
            await S.DataManager.createNewTree('Jiný');
            await S.UI.switchToTree(id);
            await S.TreeRenderer.renderAsync();
        })],
    ];
    for (const [name, step] of steps) await test.step(name, async () => {
        await step();
        // (far out the arc gives way to its ring, which turns too)
        await expect(page.locator('#tree-canvas .card-agent-dot')).toHaveCount(1);
        // (leaving the tree ends its load of images)
        await marksMove(page, name !== 'another tree');
    });
});
