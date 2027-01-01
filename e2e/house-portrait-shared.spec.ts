import { test, expect, type Browser, type Page } from '@playwright/test';
import {
    fakeBridge, fakeHousePortraitRoutes, fakeHousePictureRoutes, openResearch, poll, researchGed, BRIDGE, UUID,
    type FakeHousePortraits,
} from './research-bridge.js';

/**
 * A portrait of a house chosen by hand, the same on every device of one research (spec 145 T38, B1–B5): the computer
 * and another device over one fake research, which decides as the real one does. What was chosen before goes there once
 * and is nothing to send; a choice, its source and a removal come to the other device; two choices: the newer holds,
 * the older can be taken back in the house's portrait picker; a failed send goes again with its time, also after the
 * app was closed; a large tree on a phone only shows the picture; another tree and an older research get nothing.
 * Invented data: the Fíšek family of Bělokamen čp. 16.
 */

const KEY = 'belokamen|16', KEY2 = 'belokamen|17', KEY3 = 'belokamen|18';
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const FEATURES = ['house', 'house.look', 'house.portrait'];
const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true };
const STREET = { by: 'user', from: { kind: 'own' }, region: { x: 0.1, y: 0.1, w: 0.6, h: 0.6 }, credit: 'Google Street View', view: 'street', private: true, taken: '2023' };
const FREE = { by: 'user', from: { kind: 'web', url: 'https://obrazky.example/dum.jpg' }, region: { x: 0, y: 0, w: 1, h: 1 }, credit: 'Žofie Příkladná', license: 'CC BY-SA 4.0' };

interface User { portrait?: string; portraitSource?: Record<string, unknown>; portraitOff?: true; photo?: string }
const user = (page: Page, key = KEY): Promise<User | null> => page.evaluate(k => (window.Strom.DataManager.getData().houses as Record<string, never> | undefined)?.[k] ?? null, key);
const call = (page: Page, fn: string, ...args: unknown[]) => page.evaluate(([fn, args]) =>
    void (window.Strom.UI as unknown as Record<string, (...a: unknown[]) => unknown>)[fn as string](...args as unknown[]), [fn, args] as const);
/** Everything that waits done. */
const synced = (page: Page) => page.evaluate(() => (window.Strom.UI as unknown as { syncHousePortraits(): Promise<void> }).syncHousePortraits());
/** A picture of one colour, as a data URL. */
const picture = (page: Page, colour: string, type = 'image/jpeg', side = 64): Promise<string> => page.evaluate(([c, t, s]) => {
    const el = document.createElement('canvas');
    el.width = el.height = s as number;
    const g = el.getContext('2d')!;
    g.fillStyle = c as string;
    g.fillRect(0, 0, el.width, el.height);
    return el.toDataURL(t as string, 0.8);
}, [colour, type, side] as const);
const choose = (page: Page, portrait: string, source: unknown, key = KEY) => page.evaluate(([k, portrait, portraitSource]) => {
    window.Strom.DataManager.setHouseUserData(k as never, { portrait, portraitSource } as never, 'x');
}, [key, portrait, source] as const);
/** What would go to the research: the tree without what a received portrait writes into it. */
const withoutHouses = (page: Page): Promise<string> => page.evaluate(() => {
    const { houses, ...rest } = window.Strom.DataManager.getData() as unknown as Record<string, unknown>;
    void houses;
    return JSON.stringify(rest);
});
/** The menu's block of the research: whether it says that there is something to send. */
const researchState = (page: Page): Promise<string | null> => page.evaluate(() => {
    const el = document.querySelector('#research-menu-signal');
    return el ? `${(el as HTMLElement).hidden}|${el.className}` : null;
});

async function device(page: Page, kept: FakeHousePortraits | undefined, opts: { features?: string[]; before?: (page: Page) => Promise<void>; at?: string } = {}): Promise<FakeHousePortraits> {
    await page.clock.setFixedTime(new Date(opts.at ?? '2027-03-20T10:30:00Z'));
    const bridge = await fakeBridge(page, {
        accepts: ACCEPTS, features: opts.features ?? FEATURES, links: LINKS, treeGed: researchGed(),
        statusExtra: { houses: { on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    await fakeHousePictureRoutes(page, { houses: [{
        row: {
            id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2, years: { from: 1820, to: 1880 },
            state: 'done', at: '2027-03-01T09:00:00Z', summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
        },
        images: [],
    }], picture: false });
    const portraits = await fakeHousePortraitRoutes(page, bridge, { [KEY]: 'A0001', [KEY2]: 'A0002', [KEY3]: 'A0003' }, kept);
    await openResearch(page);
    await page.evaluate(({ uuid, base, accepts }) => localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts })),
        { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        let more = 17;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName !== 'Josef' && more <= 18) dm.updatePerson(p.id as never, { deathPlace: 'Bělokamen', deathAddress: `čp. ${more++}`, deathDate: '1890' } as never);
            if (p.firstName === 'Josef') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820' } as never);
        }
    });
    await opts.before?.(page);
    await poll(page);
    await synced(page);
    return portraits;
}

/** The other device comes to know of what the research has now. */
async function later(page: Page, portraits: FakeHousePortraits, at?: string): Promise<void> {
    if (at) await page.clock.setFixedTime(new Date(at));
    await page.evaluate(() => 0);
    void portraits;
    await poll(page);
    await synced(page);
}

async function second(browser: Browser, portraits: FakeHousePortraits, size = { width: 390, height: 844 }): Promise<Page> {
    const ctx = await browser.newContext({ viewport: size });
    const page = await ctx.newPage();
    await device(page, portraits);
    return page;
}

test('chosen before (B4): goes once without a time and without a change of the tree; the other device gets it whole (B1)', async ({ page, browser }) => {
    let png = '';
    // As an older version of the app kept it: nothing noted beside it.
    const portraits = await device(page, undefined, { before: async p => {
        png = await picture(p, '#a33', 'image/png');
        await choose(p, png, STREET);
        await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith('strom-house-portraits')) localStorage.removeItem(k); });
    } });
    expect(portraits.posts).toHaveLength(1);
    expect(portraits.posts[0]).not.toHaveProperty('at');
    expect(portraits.posts[0].portrait as string).toMatch(/^data:image\/jpeg;base64,/);
    expect(portraits.posts[0].source).toEqual(STREET);
    // Nothing of it again, and the tree kept its own picture.
    await later(page, portraits);
    expect(portraits.posts).toHaveLength(1);
    expect((await user(page))!.portrait).toBe(png);

    const other = await second(browser, portraits);
    const got = await user(other);
    expect(got!.portrait).toMatch(/^(data:image\/jpeg|strom-image|.*p:)/);
    expect(got!.portraitSource).toEqual(STREET);
    // Taken, not sent back.
    expect(portraits.posts).toHaveLength(1);
    await other.context().close();
});

test('a choice and a removal on one device are the same on the other; a row that is not there takes nothing (B1)', async ({ page, browser }) => {
    const portraits = await device(page, undefined);
    const other = await second(browser, portraits);
    await choose(page, await picture(page, '#383'), FREE);
    await synced(page);
    expect(portraits.posts.at(-1)).toMatchObject({ at: '2027-03-20T10:30:00.000Z', source: FREE });
    await later(other, portraits);
    expect((await user(other))!.portraitSource).toEqual(FREE);

    await other.clock.setFixedTime(new Date('2027-03-20T11:00:00Z'));
    await call(other, 'removeHousePortrait', KEY);
    await synced(other);
    expect(portraits.posts.at(-1)).toMatchObject({ remove: true, at: '2027-03-20T11:00:00.000Z' });
    await later(page, portraits);
    expect(await user(page)).toEqual({ portraitOff: true });

    // Chosen again here; a research whose list lost the row takes nothing from the tree.
    await page.clock.setFixedTime(new Date('2027-03-20T11:30:00Z'));
    await choose(page, await picture(page, '#338'), FREE);
    await synced(page);
    portraits.rows = [];
    await later(other, portraits);
    expect((await user(page))!.portrait).toBeTruthy();
    await other.context().close();
});

/** The research's portraits are another list now (an older backup of it, its store deleted): every device hears so. */
function researchNow(portraits: FakeHousePortraits, rows: Record<string, unknown>[]): void {
    portraits.rows = structuredClone(rows);
    for (const b of portraits.bridges) {
        const { portraits: _was, ...houses } = { ...(b.statusExtra?.houses as Record<string, unknown>) };
        void _was;
        b.statusExtra = { ...b.statusExtra, houses: { ...houses, ...(rows.length ? { portraits: { rev: `back${rows.map(r => r.rev as string).join('-')}`, count: rows.length } } : {}) } };
    }
}

for (const first of ['computer', 'phone'] as const) {
    test(`a research taken back to an older backup, the ${first} first: nothing chosen since is lost, a removal too (0101 N1)`, async ({ page, browser }) => {
        const portraits = await device(page, undefined);
        const other = await second(browser, portraits);
        for (const k of [KEY, KEY2, KEY3]) await choose(page, await picture(page, '#a33'), { ...FREE, credit: 'Stará' }, k);
        await synced(page);
        await later(other, portraits);
        const backup = structuredClone(portraits.rows);
        expect(backup).toHaveLength(3);
        for (const p of [page, other]) await p.clock.setFixedTime(new Date('2027-03-20T12:00:00Z'));
        await choose(page, await picture(page, '#3a3'), { ...FREE, credit: 'Nová' });
        await choose(other, await picture(other, '#33a'), { ...FREE, credit: 'Nová z telefonu' }, KEY2);
        await call(page, 'removeHousePortrait', KEY3);
        await synced(page);
        await later(other, portraits);
        await later(page, portraits);

        researchNow(portraits, backup);
        const order = first === 'computer' ? [page, other] : [other, page];
        for (const p of [...order, ...order]) await later(p, portraits);
        for (const p of order) {
            expect((await user(p))!.portraitSource!.credit).toBe('Nová');
            expect((await user(p, KEY2))!.portraitSource!.credit).toBe('Nová z telefonu');
            expect(await user(p, KEY3)).toEqual({ portraitOff: true });
        }
        // The older ones can still be taken back.
        for (const k of [KEY, KEY2, KEY3]) {
            const row = portraits.rows.find(r => r.house === k) as { earlier: { source: { credit: string } }[] };
            expect(row.earlier.map(e => e.source.credit)).toContain('Stará');
        }
        // Done: nothing goes again.
        const posts = portraits.posts.length;
        for (const p of order) await later(p, portraits);
        expect(portraits.posts).toHaveLength(posts);
        await other.context().close();
    });
}

test('the research lost its portraits: they go there again, once and with no change of the tree (0101 D3)', async ({ page }) => {
    const portraits = await device(page, undefined);
    await choose(page, await picture(page, '#a33'), FREE);
    await choose(page, await picture(page, '#3a3'), FREE, KEY2);
    await synced(page);
    await later(page, portraits);
    const was = await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()));
    const state = await researchState(page);
    const posts = portraits.posts.length;
    researchNow(portraits, []);
    await later(page, portraits);
    await later(page, portraits);
    expect(portraits.rows.map(r => r.house).sort()).toEqual([KEY, KEY2]);
    expect(portraits.posts).toHaveLength(posts + 2);
    expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).toBe(was);
    expect(await researchState(page)).toBe(state);
});

/** A picture large enough to be kept in the pool, as the app's own portraits are. */
const largePicture = (page: Page, light: number): Promise<string> => page.evaluate(l => {
    const el = document.createElement('canvas');
    el.width = el.height = 256;
    const g = el.getContext('2d')!;
    for (let i = 0; i < 2000; i++) { g.fillStyle = `hsl(${(i * 37) % 360} 60% ${l}%)`; g.fillRect((i * 53) % 256, (i * 31) % 256, 9, 9); }
    return el.toDataURL('image/jpeg', 0.9);
}, light);
type Top = User & { topView?: string; topViewSource?: Record<string, unknown> };
/** The app opened again over its stored tree, and what waits done. */
async function again(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.TreeManager.flush());
    await page.reload();
    await expect.poll(() => user(page).catch(() => null)).toBeTruthy();
    await poll(page);
    await synced(page);
}

test('a view from above beside a street snapshot is there after the app is opened again, and nothing goes out; one lost before comes back from the research (0101 N4)', async ({ page }) => {
    const portraits = await device(page, undefined);
    const MAP = { ...FREE, view: 'map' };
    const pictures = { portrait: await largePicture(page, 40), topView: await largePicture(page, 60) };
    await page.evaluate(([k, pictures, portraitSource, topViewSource]) => {
        window.Strom.DataManager.setHouseUserData(k as never, { ...pictures as object, portraitSource, topViewSource } as never, 'x');
    }, [KEY, pictures, STREET, MAP] as const);
    await synced(page);
    expect(portraits.posts).toHaveLength(1);
    expect(portraits.posts[0]).toHaveProperty('top');

    for (let i = 0; i < 2; i++) {
        await again(page);
        const now = await user(page) as Top;
        // Kept in the pool: the stored tree has only its reference.
        expect(now.topView!.startsWith('data:')).toBe(false);
        expect(now.topViewSource).toEqual(MAP);
        expect(portraits.posts).toHaveLength(1);
    }

    // As an older version left it: the picture gone, nothing noted beside the tree.
    await page.evaluate(k => {
        const dm = window.Strom.DataManager;
        const { topView, topViewSource, ...rest } = (dm.getData().houses as unknown as Record<string, Record<string, unknown>>)[k];
        void topView; void topViewSource;
        dm.setHouseUserData(k as never, rest as never, 'x');
        for (const key of Object.keys(localStorage)) if (key.startsWith('strom-house-portraits')) localStorage.removeItem(key);
    }, KEY);
    await again(page);
    expect((await user(page) as Top).topViewSource).toEqual(MAP);
    expect((await user(page) as Top).topView).toBeTruthy();
    expect(portraits.posts).toHaveLength(1);
    expect(portraits.rows[0]).toHaveProperty('top');
});

test('a full storage: the new portrait holds and goes out; while it waits, it is said (0101 D2)', async ({ page }) => {
    const portraits = await device(page, undefined);
    await page.evaluate(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (k: string, v: string) {
            if (k.startsWith('strom-house-portraits')) throw new DOMException('full', 'QuotaExceededError');
            set.call(this, k, v);
        };
    });
    await choose(page, await picture(page, '#a33'), FREE);
    await synced(page);
    expect(portraits.rows).toHaveLength(1);
    await expect(page.getByText('The new house portrait is not in the research yet')).toHaveCount(0);
    portraits.refuse.push(...Array.from({ length: 5 }, () => ({ status: 503, code: 'research.busy' })));
    await choose(page, await picture(page, '#3a3'), { ...FREE, credit: 'Nová' });
    // The fixed clock holds the undo's own message; the next one comes after it.
    await page.evaluate(() => window.Strom.UI.dismissUndoToast());
    await expect(page.getByText('The new house portrait is not in the research yet')).toBeVisible();
    portraits.refuse.length = 0;
    await synced(page);
    await expect.poll(async () => { await poll(page); await synced(page); return (portraits.rows[0].source as { credit: string }).credit; }).toBe('Nová');
});

for (const [name, size] of [['1440', { width: 1440, height: 900 }], ['390', { width: 390, height: 844 }]] as const) {
    test(`two choices at ${name}: the newer holds, the older comes back from the picker (B3)`, async ({ page, browser }) => {
        await page.setViewportSize(size);
        const portraits = await device(page, undefined);
        const other = await second(browser, portraits);
        // Chosen on both while neither knew of the other.
        portraits.refuse.push(...Array.from({ length: 20 }, () => ({ status: 503, code: 'research.busy' })));
        await page.clock.setFixedTime(new Date('2027-03-20T11:00:00Z'));
        await choose(page, await picture(page, '#a33'), FREE);
        await synced(page);
        expect(portraits.rows).toEqual([]);
        portraits.refuse.length = 0;
        await other.clock.setFixedTime(new Date('2027-03-20T12:00:00Z'));
        await choose(other, await picture(other, '#33a'), { ...FREE, credit: 'Vítek Ukázkový' });
        await synced(other);
        // Kept beside the tree, with the tree stored: the app closed and opened again.
        await page.evaluate(() => window.Strom.TreeManager.flush());
        await page.reload();
        await expect.poll(async () => (await user(page).catch(() => null))?.portraitSource?.credit).toBeTruthy();
        await later(page, portraits);
        // Sent again with the time it was chosen, kept as the earlier one.
        await expect.poll(async () => { await poll(page); return portraits.posts.filter(p => (p.source as { credit: string }).credit === 'Žofie Příkladná').at(-1); }).toMatchObject({ at: '2027-03-20T11:00:00.000Z', source: FREE });
        await expect.poll(async () => (await user(page))?.portraitSource?.credit).toBe('Vítek Ukázkový');

        await call(page, 'openHousePage', KEY);
        await call(page, 'pickHousePortrait', KEY, { change: true });
        const tile = page.locator('.portrait-pick-tile[data-key^="earlier:"]');
        await expect(tile).toHaveCount(1);
        await expect(tile).toContainText('Žofie Příkladná');
        await expect.poll(() => tile.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(1);
        await page.screenshot({ path: test.info().outputPath(`picker-${name}.png`) });
        // Nothing of the earlier one is in the tree, so in no output of it.
        expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).not.toContain('Žofie');
        expect(portraits.rows[0].earlier).toHaveLength(1);
        await tile.click();
        await expect.poll(async () => (await user(page))?.portraitSource?.credit).toBe('Žofie Příkladná');
        await expect(tile).toHaveCount(0);
        await later(other, portraits);
        expect((await user(other))!.portraitSource!.credit).toBe('Žofie Příkladná');
        await other.context().close();
    });
}

test('while the tree is followed live it comes too, without an undo step', async ({ page }) => {
    const portraits = await device(page, undefined);
    await page.evaluate(() => { const dm = window.Strom.DataManager; dm.setLiveTree(dm.getCurrentTreeId()); });
    await later(page, portraits);
    const undo = await page.evaluate(() => window.Strom.DataManager.canUndo());
    const [signal, rest] = [await researchState(page), await withoutHouses(page)];
    portraits.choose(KEY, { portrait: await picture(page, '#a3a'), source: STREET, at: '2027-03-20T12:00:00.000Z' });
    await later(page, portraits);
    expect((await user(page))!.portraitSource).toEqual(STREET);
    expect(await page.evaluate(() => window.Strom.DataManager.canUndo())).toBe(undo);
    expect(await researchState(page)).toBe(signal);
    expect(await withoutHouses(page)).toBe(rest);
});

test('a source the app does not know is a private one', async ({ page }) => {
    const portraits = await device(page, undefined);
    portraits.choose(KEY, { portrait: await picture(page, '#a3a'), source: { ...FREE, view: 'drone' }, at: '2027-03-20T12:00:00.000Z' });
    portraits.rows[0].private = false;
    await later(page, portraits);
    expect((await user(page))!.portraitSource).toMatchObject({ private: true });
});

test.describe('a large tree on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test('the portraits of the houses alone make it one (0101 D4)', async ({ page }) => {
        const portraits = await device(page, undefined, { features: [...FEATURES, 'ged.imageThumbs'] });
        await page.evaluate(() => { (window.Strom.UI as unknown as { liveOnPhone(): boolean }).liveOnPhone = () => true; });
        for (const k of [KEY, KEY2]) portraits.choose(k, { portrait: await picture(page, k === KEY ? '#a60' : '#06a'), source: FREE, at: '2027-03-20T12:00:00.000Z' });
        // As pictures of 80 MB each: over the limit of a phone only together.
        for (const r of portraits.rows) (r.portrait as { bytes: number }).bytes = 80 * 1024 * 1024;
        const stays = () => page.evaluate(() => {
            const ui = window.Strom.UI as unknown as { researchPhotosStay(t: unknown, r: null, w: never[]): boolean };
            return ui.researchPhotosStay(window.Strom.DataManager.getCurrentTreeId(), null, []);
        });
        expect(await stays()).toBe(false);
        await later(page, portraits);
        expect(await stays()).toBe(true);
        expect([await user(page), await user(page, KEY2)]).toEqual([null, null]);
        expect(portraits.asked).toEqual([]);
    });

    test('its portrait is only shown, asked for when it comes on screen; cut or removed it comes into the tree first', async ({ page }) => {
        const portraits = await device(page, undefined);
        await page.evaluate(() => {
            const ui = window.Strom.UI as unknown as { liveOnPhone(): boolean; researchPhotosStay(): boolean };
            ui.liveOnPhone = () => true;
            ui.researchPhotosStay = () => true;
        });
        portraits.choose(KEY, { portrait: await picture(page, '#a60'), source: FREE, at: '2027-03-20T12:00:00.000Z' });
        await later(page, portraits);
        expect(await user(page)).toBeNull();
        expect(portraits.asked).toEqual([]);
        await call(page, 'openHousePage', KEY);
        const img = page.locator('#house-page-modal #hp-sec-facts [data-pp-zoom] img');
        await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.src.startsWith('blob:') && i.naturalWidth > 1)).toBe(true);
        await expect(page.locator('#house-page-modal #hp-sec-facts')).toContainText('Žofie Příkladná');
        expect(portraits.asked).toHaveLength(1);
        expect(await user(page)).toBeNull();
        await page.screenshot({ path: test.info().outputPath('phone-shown.png') });

        await page.locator('#house-page-modal .pp-more').click();
        await page.locator('#house-page-modal .pp-menu [data-hp-menu="portrait-remove"]').click();
        await expect.poll(() => user(page)).toEqual({ portraitOff: true });
        await synced(page);
        expect(portraits.posts.at(-1)).toMatchObject({ remove: true, base: expect.any(String) });
        await expect(img).toHaveCount(0);
    });
});

test('another tree gets nothing of it, and an older research is asked and told nothing (B5)', async ({ page }) => {
    const portraits = await device(page, undefined);
    await choose(page, await picture(page, '#a33'), FREE);
    await synced(page);
    const sent = portraits.posts.length;
    await page.evaluate(async () => {
        const dm = window.Strom.DataManager as unknown as { switchTree(id: string): Promise<void> };
        const tm = window.Strom.TreeManager as unknown as { createTree(n: string): string | Promise<string> };
        await dm.switchTree(await tm.createTree('Jiný strom'));
    });
    await later(page, portraits);
    expect(await user(page)).toBeNull();
    expect(portraits.posts).toHaveLength(sent);
});

test('an older research: no request of it, the portrait stays', async ({ page }) => {
    const asked: string[] = [];
    page.on('request', r => { if (r.url().includes('/houses/portrait')) asked.push(r.url()); });
    const portraits = await device(page, undefined, { features: ['house', 'house.look'] });
    await choose(page, await picture(page, '#a33'), FREE);
    await later(page, portraits);
    expect(asked).toEqual([]);
    expect((await user(page))!.portraitSource).toEqual(FREE);
});
