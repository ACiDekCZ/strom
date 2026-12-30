import { test, expect, Page, Route } from '@playwright/test';
import { seedSetting } from './helpers.js';
import {
    fakeBridge, fakeHousePictureRoutes, fakeMaterial, openResearch, poll, researchGed, BRIDGE, UUID,
    type FakeHousePicturesHouse,
} from './research-bridge.js';

/**
 * A town's houses at once (spec 145 T18): Houses › a town's ⋯ › "Look up house locations", "Find the houses'
 * history…", "Write stories about the houses" (the AI badge alone: the agent through the bridge, no terminal), then the
 * portraits; each only with its feature. Each asks the research's preview first (`preview: true`) and says what it
 * found in a dialog (houses, those already in the queue, sessions, time, the price only when measured, the houses
 * left out by reason); a yes sends the same houses without the preview. Nothing to do is a sentence. A fake bridge
 * with invented data: the Fíšek family of Bělokamen čp. 16 and čp. 4.
 */

const DESKTOP = { width: 1440, height: 900 };
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const BASE_FEATURES = ['house', 'house.material', 'house.look', 'house.auto', 'material.list', 'material.thumb', 'material.assign',
    'house.findPicture', 'house.pictureKind', 'house.manualTask'];
const MANY = ['house.locate', 'house.requestMany', 'house.storyMany'];
const HEAD = 'a'.repeat(40);

/** A house with only its portrait looked up: its history not researched (spec 208 K7.1). */
function house(key: string, id: string, no: string): FakeHousePicturesHouse {
    return {
        row: {
            id, key, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: no, persons: 2,
            years: { from: 1820, to: 1880 }, state: 'done', work: 'house', at: '2027-03-01T09:00:00Z',
            summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
        },
        images: [],
    };
}

interface Asked { path: string; body: { houses: string[]; preview?: boolean; top?: boolean } }

/** What the research answers a preview and a write of each kind, set by each test. */
type Replies = Record<string, { preview: unknown; write?: unknown }>;

async function setup(page: Page, features: string[], replies: Replies): Promise<Asked[]> {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const material = fakeMaterial({ files: [], batches: [], people: {} });
    const houseState = { on: false, rev: 'r1', counts: { done: 2, running: 0, queued: 0, waiting: 0, held: 0 }, auto: { houses: 2, towns: 1 },
        privatePictures: false };
    await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features, links: LINKS, material, treeGed: researchGed(),
        statusExtra: { houses: houseState },
    });
    await fakeHousePictureRoutes(page, { houses: [house('belokamen|16', 'A0001', '16'), house('belokamen|4', 'A0002', '4')], picture: true });
    const asked: Asked[] = [];
    // Registered after the houses' routes: these three first.
    await page.route(u => ['locate', 'request', 'story'].some(k => `${u.origin}${u.pathname}` === `${BRIDGE}/houses/${k}`), async (route: Route) => {
        const req = route.request();
        const body = JSON.parse(req.postData() ?? 'null') as { houses?: string[]; house?: string; preview?: boolean; top?: boolean } | null;
        const path = new URL(req.url()).pathname.replace(/^.*\/houses\//, '');
        if (req.method() !== 'POST' || !Array.isArray(body?.houses)) { await route.fallback(); return; }
        asked.push({ path, body: body as Asked['body'] });
        const r = replies[path]!;
        await route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ ...(body!.preview ? r.preview as object : r.write as object), head: HEAD, parent: HEAD }) });
    });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 4', deathDate: '1880' } as never);
            }
        }
    });
    await poll(page);
    return asked;
}

const toast = (page: Page, text: string) => page.locator('.toast, .undo-toast').filter({ hasText: text });

async function townMenu(page: Page) {
    await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
    const more = page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-town-more');
    await more.click();
    return page.locator('.context-menu').last();
}

test.describe('A town\'s houses at once (spec 145 T18)', () => {
    test.use({ viewport: DESKTOP });

    test('the ⋯ in order locate, history, story, portraits, each with the AI badge alone; locate: the dialog from the preview, a yes without it', async ({ page }) => {
        const asked = await setup(page, [...BASE_FEATURES, ...MANY], {
            locate: {
                preview: { preview: true, houses: ['A0001'], alive: ['A0002'], skipped: [], tasks: 1, estimate: { minutes: 10, usd: 0.4, measured: false } },
                write: { locate: [{ house: 'A0001', task: 'T0040', made: true }, { house: 'A0002', task: 'T0030', made: false }], skipped: [],
                    estimate: { minutes: 10, measured: false } },
            },
        });
        const menu = await townMenu(page);
        const items = menu.locator('[role="menuitem"]');
        // Each with the count of the town's houses it takes (spec 145 T31 §2.2).
        await expect(items).toHaveText(['Look up house locations \\(\\d+\\)', 'Research the unresearched \\(\\d+\\)…', 'Write stories about the houses \\(\\d+\\)',
            'Look up portraits \\(\\d+\\)'].map(t => new RegExp(t)));
        await expect(menu.locator('.research-ai-badge')).toHaveCount(4);
        await expect(menu.locator('.research-open-mark')).toHaveCount(0);
        await menu.getByText('Look up house locations').click();
        await expect(page.locator('#confirm-title')).toHaveText('Look up house locations · Bělokamen');
        const msg = page.locator('#confirm-message');
        await expect(msg).toContainText('The location is looked up for 2 houses in 1 town that need it.');
        await expect(msg).toContainText('1 house has a task in the queue already.');
        await expect(msg).toContainText('1 new research session, about');
        // Not measured yet: no price.
        await expect(msg).not.toContainText('USD');
        await expect(page.locator('#confirm-check-input')).toHaveCount(0);
        // The agent's work through the bridge (spec 145 T31 §2.3): the button with the AI badge alone.
        await expect(page.locator('#confirm-ok-btn')).toContainText('Look up');
        await expect(page.locator('#confirm-ok-btn .research-ai-badge')).toHaveCount(1);
        await expect(page.locator('#confirm-ok-btn .research-open-mark')).toHaveCount(0);
        expect(asked).toEqual([{ path: 'locate', body: { houses: expect.arrayContaining(['A0001', 'A0002']), preview: true } }]);
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => asked.length).toBe(2);
        expect(asked[1]!.body.preview).toBeUndefined();
        expect([...asked[1]!.body.houses].sort()).toEqual(['A0001', 'A0002']);
        await expect(toast(page, 'Location lookup in the queue for 2 houses.')).toBeVisible();
    });

    test('the histories: the price once measured, the houses left out by reason, "On top of the queue" sent as top', async ({ page }) => {
        const asked = await setup(page, [...BASE_FEATURES, ...MANY], {
            request: {
                preview: { preview: true, houses: ['A0001'], alive: [], tasks: 1, estimate: { minutes: 30, usd: 1.25, measured: true },
                    skipped: [{ house: 'A0002', reasonCode: 'house.done' }] },
                write: { tasks: [{ task: 'T0041', houses: ['A0001'], made: true }], skipped: [{ house: 'A0002', reasonCode: 'house.done' }],
                    estimate: { minutes: 30, usd: 1.25, measured: true } },
            },
        });
        const menu = await townMenu(page);
        await menu.getByText('Research the unresearched').click();
        await expect(page.locator('#confirm-title')).toHaveText('Research the houses · Bělokamen');
        await expect(page.locator('#confirm-message')).toContainText('USD');
        await expect(page.locator('.confirm-list-lead')).toHaveText('Left out:');
        await expect(page.locator('.confirm-list li')).toHaveText(['research already done (again only one house at a time): 1']);
        const box = page.locator('#confirm-check-top');
        await expect(box).toBeChecked();
        await expect(page.locator('.confirm-check-label')).toHaveText('On top of the queue');
        await box.uncheck();
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => asked.length).toBe(2);
        expect(asked[0]!.body).toMatchObject({ preview: true });
        expect(asked[0]!.body.top).toBeUndefined();
        expect(asked[1]!.body.top).toBe(false);
        await expect(toast(page, 'House history in the queue for 1 house.')).toBeVisible();
    });

    test('stories with nothing to do: a sentence with the reasons, no dialog; without the features only the portraits', async ({ page }) => {
        const asked = await setup(page, [...BASE_FEATURES, 'house.storyMany'], {
            story: { preview: { preview: true, houses: [], alive: [], tasks: 0, estimate: { minutes: 0, measured: true },
                skipped: [{ house: 'A0001', reasonCode: 'house.story.early' }, { house: 'A0002', reasonCode: 'house.story.early' }] } },
        });
        const menu = await townMenu(page);
        await expect(menu.getByText('Look up house locations')).toHaveCount(0);
        await expect(menu.getByText('Research the unresearched')).toHaveCount(0);
        await menu.getByText('Write stories about the houses').click();
        await expect(toast(page, 'None of the town’s houses is ready for a story. History not researched yet: 2.')).toBeVisible();
        await expect(page.locator('#confirm-title')).toBeHidden();
        expect(asked).toHaveLength(1);
    });

    test('one house: its page\'s ⋯ › Look up house location (the AI badge alone), the dialog from the preview, a yes with the one house (drobnosti 18. 12.)', async ({ page }) => {
        const asked = await setup(page, [...BASE_FEATURES, ...MANY], {
            locate: {
                preview: { preview: true, houses: ['A0001'], alive: [], skipped: [], tasks: 1, estimate: { minutes: 5, usd: 0.2, measured: true } },
                write: { locate: [{ house: 'A0001', task: 'T0042', made: true }], skipped: [], estimate: { minutes: 5, usd: 0.2, measured: true } },
            },
        });
        await page.evaluate(() => window.Strom.UI.openHousePage('belokamen|16'));
        const win = page.locator('#house-page-modal');
        await expect(win.locator('#hp-title')).toHaveText('Bělokamen čp. 16');
        await win.locator('.pp-more').click();
        const item = win.locator('.pp-menu [data-hp-menu="locate"]');
        await expect(item).toHaveText(/Look up house location/);
        await expect(item.locator('.research-ai-badge')).toHaveCount(1);
        await expect(item.locator('.research-open-mark')).toHaveCount(0);
        await item.click();
        await expect(page.locator('#confirm-title')).toHaveText('Look up house location · Bělokamen čp. 16');
        const msg = page.locator('#confirm-message');
        await expect(msg).toContainText('The location of the house is looked up.');
        await expect(msg).toContainText('1 new research session, about');
        await expect(msg).toContainText('USD');
        await expect(page.locator('#confirm-ok-btn')).toHaveText('Look up');
        expect(asked).toEqual([{ path: 'locate', body: { houses: ['A0001'], preview: true } }]);
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => asked.length).toBe(2);
        expect(asked[1]!.body).toEqual({ houses: ['A0001'] });
        await expect(toast(page, 'House location lookup in the queue.')).toBeVisible();
    });

    test('one house in the Houses list: offered without a point, not with one nor without house.locate; nothing to do says the research\'s reason (drobnosti 18. 12.)', async ({ page }) => {
        const asked = await setup(page, [...BASE_FEATURES, ...MANY], {
            locate: { preview: { preview: true, houses: [], alive: [], tasks: 0, estimate: { minutes: 0, measured: true },
                skipped: [{ house: 'A0001', reasonCode: 'house.locate.nonew' }] } },
        });
        await page.evaluate(() => window.Strom.DataManager.setHousesUserData({ 'belokamen|4': { location: { lat: 49.6118, lng: 15.2251, how: 'manual' } } } as never, 'test'));
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        // One person each: both houses under the town's "More houses", their ⋯ the same.
        await page.locator('#houses-modal .house-more-h').click();
        const rowMenu = async (key: string) => {
            await page.locator(`#houses-modal .house-row[data-house="${key}"] .house-more-btn`).click();
            const menu = page.locator('.houses-menu');
            await expect(menu).toBeVisible();
            return menu;
        };
        let menu = await rowMenu('belokamen|4');
        await expect(menu.getByText('Look up house location')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(menu).toBeHidden();
        menu = await rowMenu('belokamen|16');
        const item = menu.locator('[role="menuitem"]').filter({ hasText: 'Look up house location' });
        await expect(item.locator('.research-ai-badge')).toHaveCount(1);
        await item.click();
        await expect(toast(page, 'The house location is not looked up: not found before, nothing new since.')).toBeVisible();
        await expect(page.locator('#confirm-title')).toBeHidden();
        expect(asked).toEqual([{ path: 'locate', body: { houses: ['A0001'], preview: true } }]);
    });

    test('one house without house.locate: no Look up house location on its page (drobnosti 18. 12.)', async ({ page }) => {
        await setup(page, [...BASE_FEATURES, 'house.storyMany'], {});
        await page.evaluate(() => window.Strom.UI.openHousePage('belokamen|16'));
        const win = page.locator('#house-page-modal');
        await expect(win.locator('#hp-title')).toHaveText('Bělokamen čp. 16');
        await win.locator('.pp-more').click();
        await expect(win.locator('.pp-menu [data-hp-menu="find-portrait"]')).toBeVisible();
        await expect(win.locator('.pp-menu [data-hp-menu="locate"]')).toHaveCount(0);
    });
    // spec 145 T31 §2 and §4 "Kontrola": the bar's ⋯ over the houses of the view, its dialog with "Houses below the
    // threshold too" (unticked; both previews asked at once, ticking it switches the message, a yes sends them).
    test('the bar\'s ⋯: "Research the unresearched (N)…" over the ancestors\' houses, the dialog with "Houses below the threshold too"', async ({ page }) => {
        await setup(page, [...BASE_FEATURES, ...MANY], {});
        // Jan, Josef's son, born and died at čp. 16 too: čp. 16 a house over the threshold (1820–1900), čp. 4 (Josef's
        // death alone) below it; both houses of Josef, the person in the tree's centre.
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
                if (p.firstName === 'Jan') {
                    dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850',
                        deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1900' } as never);
                }
            }
        });
        const asked: { houses: string[]; preview?: boolean; top?: boolean }[] = [];
        // Registered last, so first: the preview of the houses sent, a session each.
        await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses/request`, async (route: Route) => {
            const body = JSON.parse(route.request().postData() ?? 'null') as { houses?: string[]; preview?: boolean; top?: boolean } | null;
            if (route.request().method() !== 'POST' || !Array.isArray(body?.houses)) { await route.fallback(); return; }
            asked.push(body as { houses: string[] });
            const n = body!.houses!.length;
            const reply = body!.preview
                ? { preview: true, houses: body!.houses, alive: [], skipped: [], tasks: n, estimate: { minutes: 30 * n, measured: false } }
                : { tasks: body!.houses!.map((h, i) => ({ task: `T005${i}`, houses: [h], made: true })), skipped: [], estimate: { minutes: 30 * n, measured: false } };
            await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...reply, head: HEAD, parent: HEAD }) });
        });
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await expect(page.locator('#houses-view')).toHaveValue('ancestors');
        const barMore = page.locator('#houses-bar-more');
        await expect(barMore).toBeVisible();
        await barMore.click();
        const menu = page.locator('.houses-menu');
        await expect(menu).toBeVisible();
        const request = menu.locator('[role="menuitem"][data-action="many-request"]');
        await expect(request).toContainText('Research the unresearched (2)…');
        await expect(request.locator('.menu-item-note')).toHaveText('Ancestors’ houses: Josef Fíšek · 1 town');
        await expect(menu.locator('[role="menuitem"]')).toHaveText([/^Research the unresearched/, /^Look up locations of the houses shown/,
            /^Look up portraits of the houses shown/, /^Write stories about the houses shown/, /^Save filter as a list…Not possible as a condition: Ancestors’ houses/]);
        // The agent's work through the bridge: the AI badge alone.
        await expect(menu.locator('.research-ai-badge')).toHaveCount(4);
        await expect(menu.locator('.research-open-mark')).toHaveCount(0);
        await request.click();
        await expect(page.locator('#confirm-title')).toHaveText('Research the houses · Ancestors’ houses: Josef Fíšek');
        const msg = page.locator('#confirm-message');
        await expect(msg).toContainText('The research will look into 1 house in 1 town');
        // Its number and the one below the threshold are the button's.
        await expect(msg).toContainText('1 more unresearched house is below the threshold');
        const below = page.locator('#confirm-check-below');
        await expect(below).not.toBeChecked();
        await expect(page.locator('label.confirm-check', { has: below }).locator('.confirm-check-label')).toHaveText('Houses below the threshold too (1)');
        await expect(page.locator('label.confirm-check', { has: below }).locator('.confirm-check-hint')).toContainText('2 houses, 2 sessions');
        await expect(page.locator('#confirm-check-top')).toBeChecked();
        // Both previews at once: the houses over the threshold, and with those below it.
        await expect.poll(() => asked.map(a => [...a.houses].sort()).sort((a, b) => a.length - b.length)).toEqual([['A0001'], ['A0001', 'A0002']]);
        await below.check();
        await expect(msg).toContainText('The research will look into 2 houses in 1 town');
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => asked.length).toBe(3);
        expect(asked[2]!.preview).toBeUndefined();
        expect([...asked[2]!.houses].sort()).toEqual(['A0001', 'A0002']);
        await expect(toast(page, 'House history in the queue for 2 houses.')).toBeVisible();
    });

    // Spec 208 K7: the button in the bar itself, with the ⋯'s name and count; the bar holds at every width.
    for (const width of [390, 768, 1024, 1440]) {
        test(`"Research the unresearched (N)…" in the bar at ${width} px: its count, the bar not broken, the dialog; German`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await seedSetting(page, 'language', 'de');
            await setup(page, [...BASE_FEATURES, ...MANY], {
                request: { preview: { preview: true, houses: ['A0001'], alive: [], tasks: 1, estimate: { minutes: 30, measured: false },
                    skipped: [{ house: 'A0002', reasonCode: 'house.done' }] } },
            });
            await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
            const btn = page.locator('#houses-unresearched');
            await expect(btn).toHaveText(/Nicht erforschte erforschen \(\d+\)…/);
            await expect(btn.locator('.research-ai-badge')).toHaveCount(1);
            await expect(btn.locator('.research-open-mark')).toHaveCount(0);
            const bar = await page.locator('#houses-modal .houses-bar').evaluate((el) => {
                const b = el.getBoundingClientRect();
                const boxes = [...el.querySelectorAll<HTMLElement>('input, select, button')].filter(x => x.offsetParent)
                    .map(x => ({ id: x.id || x.className, r: x.getBoundingClientRect() }));
                const more = boxes.find(x => x.id === 'houses-bar-more')!;
                const me = boxes.find(x => x.id === 'houses-unresearched')!;
                return {
                    over: el.scrollWidth - el.clientWidth,
                    inside: me.r.left >= b.left - 1 && me.r.right <= b.right + 1,
                    cut: document.getElementById('houses-unresearched')!.scrollWidth > document.getElementById('houses-unresearched')!.clientWidth,
                    width: me.r.width / b.width,
                    moreAlone: !boxes.some(x => x.id !== 'houses-bar-more' && Math.abs((x.r.top + x.r.bottom) / 2 - (more.r.top + more.r.bottom) / 2) < 12),
                    overlaps: boxes.filter(x => x !== me && x.r.left < me.r.right - 1 && x.r.right > me.r.left + 1 && x.r.top < me.r.bottom - 1 && x.r.bottom > me.r.top + 1).map(x => x.id),
                };
            });
            // The ⋯ never alone on a line of its own.
            expect(bar.moreAlone).toBe(false);
            expect(bar).toMatchObject({ over: 0, inside: true, cut: false, overlaps: [] });
            if (width === 390) expect(bar.width).toBeGreaterThan(0.85);
            // The bar's ⋯: the same name and count.
            const label = (await btn.textContent())!.replace(/\s+/g, ' ').trim();
            await page.locator('#houses-bar-more').click();
            await expect(page.locator('.houses-menu [data-action="many-request"]')).toContainText(/\(\d+\)…/.exec(label)![0]);
            await page.keyboard.press('Escape');
            await btn.click();
            await expect(page.locator('#confirm-title')).toContainText('Häuser erforschen');
            await expect(page.locator('.confirm-list li')).toHaveCount(1);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
        });
    }
});
