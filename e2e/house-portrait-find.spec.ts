import { test, expect, Page, Route } from '@playwright/test';
import {
    fakeBridge, fakeHousePictureRoutes, fakeMaterial, openResearch, poll, researchGed, BRIDGE, UUID,
    type FakeBridge, type FakeHousePictures, type FakeHousePicturesHouse,
} from './research-bridge.js';

/**
 * Looking up a house's portrait (spec 145 T15): ⋯ of a house without a portrait › "Look up house portrait" (the AI
 * badge alone: the agent through the bridge), its task queued on the page; "Portrait not found" in The building, the
 * street view under the header's facts (Mapy.com, Google) and "Paste snapshot…" (the tree's data only, private use,
 * the opened link as its source; spec 145 T28 §2), which closes the house's manual task (§5); Houses › a town's ⋯ ›
 * "Look up portraits" asks first, then one request for the town's houses without one; the research's setting
 * "For private use: also pictures without a free licence" in Research for this tree. A fake bridge with invented
 * data: the Fíšek family of Bělokamen čp. 16 and čp. 4.
 */

const DESKTOP = { width: 1440, height: 900 };
const KEY = 'belokamen|16';
const KEY4 = 'belokamen|4';
/** A one-pixel picture: the house's portrait (the view from above or a street snapshot). */
const TOP = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const FEATURES = ['house', 'house.material', 'house.look', 'house.auto', 'material.list', 'material.thumb', 'material.assign',
    'house.findPicture', 'house.pictureKind', 'settings.privatePictures', 'house.manualTask'];
const ESTIMATE = {
    houses: 2, towns: 1, minutes: 60, usd: 2.4, measured: true, perHouse: { minutes: 30, usd: 1.2 }, perTown: { minutes: 20, usd: 0.9 },
    perPicture: { minutes: 5, usd: 0.2 },
};

function house(key: string, id: string, no: string, extra: Partial<FakeHousePicturesHouse> = {}): FakeHousePicturesHouse {
    return {
        row: {
            id, key, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: no, persons: 2,
            years: { from: 1820, to: 1880 }, state: 'done', at: '2027-03-01T09:00:00Z',
            summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
        },
        images: [],
        ...extra,
    };
}

interface Setup {
    bridge: FakeBridge;
    houses: FakeHousePictures;
    settings: unknown[];
}

async function setup(page: Page, opts: { notFound?: boolean } = {}): Promise<Setup> {
    // Not at midnight UTC: the toasts' dates stay on their day.
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const h16 = house(KEY, 'A0001', '16', opts.notFound
        ? { pictureSearch: { at: '2027-03-19', found: false, text: 'no picture with a free licence' } } : {});
    const h4 = house(KEY4, 'A0002', '4');
    const material = fakeMaterial({ files: [], batches: [], people: {} });
    const houseState = { on: false, rev: 'r1', counts: { done: 2, running: 0, queued: 0, waiting: 0, held: 0 }, auto: { houses: 2, towns: 1 },
        estimate: ESTIMATE, privatePictures: false };
    const bridge = await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features: FEATURES, links: LINKS, material, treeGed: researchGed(),
        statusExtra: { houses: houseState },
    });
    const houses = await fakeHousePictureRoutes(page, { houses: [h16, h4], picture: true });
    const settings: unknown[] = [];
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/settings/pictures`, async (route: Route) => {
        const body = JSON.parse(route.request().postData() ?? 'null') as { private: boolean };
        settings.push(body);
        houseState.privatePictures = body.private;
        await route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify({ private: body.private, head: 'a'.repeat(40), parent: 'b'.repeat(40) }) });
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
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
        dm.setHousesUserData({ 'belokamen|16': { location: { lat: 49.6118, lng: 15.2251, how: 'manual' } } } as never, 'test');
    });
    await poll(page);
    return { bridge, houses, settings };
}

const win = (page: Page) => page.locator('#house-page-modal');
const toast = (page: Page, text: string) => page.locator('.toast, .undo-toast').filter({ hasText: text });
const portraitOf = (page: Page) => page.evaluate(k => {
    const u = window.Strom.DataManager.getData().houses?.[k] as { portrait?: string; portraitSource?: Record<string, unknown> } | undefined;
    return { portrait: u?.portrait ?? null, source: u?.portraitSource ?? null };
}, KEY);

async function openPage(page: Page): Promise<void> {
    await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
    await expect(win(page).locator('#hp-title')).toHaveText('Bělokamen čp. 16');
}

test.describe('Looking up a house portrait (spec 145 T15)', () => {
    test.use({ viewport: DESKTOP });

    test('⋯ › Look up house portrait: the AI badge alone, one task on top, the search queued on the page and not offered again', async ({ page }) => {
        const { houses } = await setup(page);
        await openPage(page);
        await win(page).locator('.pp-more').click();
        const item = win(page).locator('.pp-menu [data-hp-menu="find-portrait"]');
        await expect(item).toContainText('Look up house portrait');
        await expect(item.locator('.research-ai-badge')).toHaveCount(1);
        await expect(item.locator('.research-open-mark')).toHaveCount(0);
        // Manual tasks are gone (spec 145 T28 §5).
        await expect(win(page).locator('.pp-menu [data-hp-menu="manual-task"]')).toHaveCount(0);
        await item.click();
        await expect.poll(() => houses.asks).toEqual([{ house: 'A0001', find: true, points: { A0001: { lat: 49.6118, lon: 15.2251 } } }]);
        await expect(toast(page, 'Looking up the house portrait is in the queue.')).toBeVisible();
        await expect(win(page).locator('.hp-look-find')).toHaveText('Portrait search queued.');
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu [data-hp-menu="find-portrait"]')).toHaveCount(0);
    });

    test('a house with the view from above alone is offered Look up house portrait on its page and in the list; a street snapshot is not (drobnosti 18. 12.)', async ({ page }) => {
        await setup(page);
        const setPortrait = (view: 'map' | 'street') => page.evaluate(({ k, view, img }) => {
            window.Strom.DataManager.setHousesUserData({ [k]: {
                location: { lat: 49.6118, lng: 15.2251, how: 'manual' },
                portrait: img, portraitSource: { by: 'user', from: { kind: 'own' }, region: { x: 0, y: 0, w: 1, h: 1 }, view },
            } } as never, 'test');
        }, { k: KEY, view, img: TOP });
        const listItem = async () => {
            await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
            await page.locator(`#houses-modal .house-row[data-house="${KEY}"] .house-more-btn`).click();
            await expect(page.locator('.houses-menu')).toBeVisible();
            const n = await page.locator('.houses-menu [role="menuitem"][data-action="find-portrait"]').count();
            await page.keyboard.press('Escape');
            await page.evaluate(() => window.Strom.UI.closeHousesWindow());
            return n;
        };
        await setPortrait('map');
        await openPage(page);
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu [data-hp-menu="find-portrait"]')).toContainText('Look up house portrait');
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await expect(win(page)).toBeHidden();
        expect(await listItem()).toBe(1);
        await setPortrait('street');
        expect(await listItem()).toBe(0);
        await openPage(page);
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu [data-hp-menu="portrait-change"]')).toBeVisible();
        await expect(win(page).locator('.pp-menu [data-hp-menu="find-portrait"]')).toHaveCount(0);
    });

    test('Portrait not found; the street view under the header, Paste snapshot… as a private street picture with its link (spec 145 T28)', async ({ page }) => {
        const { houses } = await setup(page, { notFound: true });
        await openPage(page);
        const nf = win(page).locator('.hp-look-nf');
        await expect(nf.locator('.hp-note')).toHaveText('Portrait not found: no picture with a free licence.');
        await expect(nf.locator('a[data-pano], button')).toHaveCount(0);
        const street = win(page).locator('.hp-hero .hps');
        await expect(street.locator('.hps-l')).toHaveText('Street view:');
        const sv = street.locator('a[data-pano="streetview"]');
        await expect(sv).toHaveText('Google ↗');
        await expect(sv).toHaveAttribute('href', 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=49.61180,15.22510');
        await expect(sv).toHaveAttribute('target', '_blank');
        // A point in Czechia: Mapy.com first.
        await expect(street.locator('a[data-pano]').first()).toHaveText('Mapy.com ↗');
        // No portrait yet: the steps open, no "How it works".
        await expect(street.locator('.hps-steps li')).toHaveCount(4);
        await expect(street.locator('details.hps-how')).toHaveCount(0);
        // No mark on the actions (a person's work, the tree's data).
        await expect(street.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);

        // Opening the panorama remembers it as the snapshot's source (the new window itself is not followed).
        await page.context().route('https://www.google.com/**', r => r.fulfill({ status: 200, body: 'ok' }));
        const [popup] = await Promise.all([page.waitForEvent('popup'), sv.click()]);
        await popup.close();
        // The clipboard holds a picture (stubbed: no permission is given to the page).
        await page.evaluate(async () => {
            const c = document.createElement('canvas');
            c.width = 480;
            c.height = 320;
            const g = c.getContext('2d')!;
            g.fillStyle = '#8a9bb0';
            g.fillRect(0, 0, 480, 320);
            const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
            Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
                read: async () => [{ types: ['image/png'], getType: async () => blob }],
            } });
        });
        await street.getByRole('button', { name: 'Paste snapshot…' }).click();
        const editor = page.locator('.pe-overlay');
        await expect(editor).toBeVisible();
        // The tree's data only: no "Also to the research".
        await expect(editor.getByText('Also to the research')).toHaveCount(0);
        // "Use as portrait?" with the Google source already chosen (the panorama opened above), no date (§3).
        await expect(editor.locator('#pe-title')).toHaveText('Use as portrait?');
        await expect(editor.locator('.pe-src-seg [data-src="google"]')).toHaveAttribute('aria-pressed', 'true');
        await editor.getByRole('button', { name: 'Save', exact: true }).click();
        await expect(toast(page, 'Street snapshot saved as the house portrait.')).toBeVisible();
        await expect.poll(async () => (await portraitOf(page)).source).toMatchObject({
            by: 'user', from: { kind: 'own' }, private: true, view: 'street', credit: 'Google Street View',
            source: 'https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=49.61180,15.22510',
        });
        await expect(win(page).locator('.hp-portrait-by')).toContainText('Street view · Google Street View · licence unknown · private use');
        await expect(win(page).locator('.hp-look-nf')).toHaveCount(0);
        // A street snapshot now: the steps folded under "How it works", kept open over a redraw.
        const how = win(page).locator('.hp-hero .hps details.hps-how');
        await expect(how).not.toHaveAttribute('open');
        // `toggle` comes as its own task after the click (later under the page clock): the redraw waits for it.
        const toggled = page.evaluate(() => new Promise<void>(r => document.addEventListener('toggle', () => r(), { capture: true, once: true })));
        await how.locator('summary').click();
        await expect(how).toHaveAttribute('open', '');
        await toggled;
        await page.evaluate(() => window.Strom.UI.refreshHousePage());
        await expect(win(page).locator('.hp-hero .hps details.hps-how')).toHaveAttribute('open', '');
        // The house's open manual task closed quietly.
        await expect.poll(() => houses.manual ?? []).toEqual([{ houses: ['A0001'], what: 'panorama', done: true }]);
        // Edit crop and Remove are no new portrait: no further task is closed (§5).
        await win(page).locator('.pp-more').click();
        await win(page).locator('.pp-menu [data-hp-menu="portrait-crop"]').click();
        await expect(editor).toBeVisible();
        await editor.locator('.pe-primary').click();
        await expect(editor).toHaveCount(0);
        await win(page).locator('.pp-more').click();
        await win(page).locator('.pp-menu [data-hp-menu="portrait-remove"]').click();
        await expect(toast(page, 'House portrait removed.')).toBeVisible();
        await poll(page);
        expect(houses.manual).toEqual([{ houses: ['A0001'], what: 'panorama', done: true }]);
    });

    test('Go through the town\'s houses with a research: Save and next closes the house\'s manual task, the summary says so (spec 145 T28 §4, §5)', async ({ page }) => {
        const { houses } = await setup(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        await page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first().locator('.house-town-more').click();
        const item = page.locator('.houses-menu .context-menu-item').filter({ hasText: 'Go through the town’s houses' });
        await expect(item).toHaveText('Go through the town’s houses (1)');
        await item.click();
        const ed = page.locator('.pe-overlay');
        await expect(ed.locator('.pe-count')).toHaveText('1 of 1');
        // Opening the walk closes nothing yet.
        expect(houses.manual ?? []).toEqual([]);
        await page.evaluate(async () => {
            const c = document.createElement('canvas');
            c.width = 640; c.height = 400;
            const g = c.getContext('2d')!;
            g.fillStyle = '#6b8f71'; g.fillRect(0, 0, 640, 400);
            const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
            const dt = new DataTransfer();
            dt.items.add(new File([blob], 'image.png', { type: 'image/png' }));
            document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        });
        await expect(ed.locator('.pe-primary')).toBeEnabled();
        await ed.locator('.pe-primary').click();
        const done = page.locator('.pe-dialog.is-done');
        await expect(done.locator('.pe-done p').first()).toHaveText('Saved 1, skipped 0.');
        await expect(done.locator('.pe-done-m')).toHaveText('The research’s manual tasks of the saved houses were closed.');
        await expect.poll(() => houses.manual ?? []).toEqual([{ houses: ['A0001'], what: 'panorama', done: true }]);
        await done.locator('.pe-done-close').click();
        await expect(page.locator('.pe-overlay')).toHaveCount(0);
    });

    test('Houses › a town\'s ⋯ › Look up portraits: asks with the houses and the cost, then one request for them', async ({ page }) => {
        const { houses } = await setup(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow({}));
        const town = page.locator('.house-town').filter({ hasText: 'Bělokamen' }).first();
        const more = town.locator('.house-town-more');
        await expect(more).toBeVisible();
        await more.click();
        const menu = page.locator('.context-menu').last();
        await expect(menu.getByText('Look up portraits (1)')).toBeVisible();
        await expect(menu.locator('.research-ai-badge')).toHaveCount(1);
        await expect(menu.locator('.research-open-mark')).toHaveCount(0);
        await menu.getByText('Look up portraits').click();
        await expect(page.locator('#confirm-title')).toContainText('Bělokamen');
        await expect(page.locator('#confirm-message')).toContainText('1 house without a portrait.');
        await page.locator('#confirm-cancel-btn').click();
        expect(houses.asks).toEqual([]);
        await more.click();
        await page.locator('.context-menu').last().getByText('Look up portraits').click();
        await page.locator('#confirm-ok-btn').click();
        await expect.poll(() => houses.asks.length).toBe(1);
        // The town's houses over the threshold only (spec 145 T31 §2): čp. 16; čp. 4 (Josef's death alone) is below it.
        // The research's id, with the point the tree knows keyed by it.
        expect(houses.asks[0]).toEqual({ house: 'A0001', find: true, points: { A0001: { lat: 49.6118, lon: 15.2251 } } });
    });

    test('Research for this tree: For private use: also pictures without a free licence, written at once, no mark', async ({ page }) => {
        const { settings } = await setup(page);
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        const sw = page.locator('#research-houses-private');
        await expect(sw).not.toBeChecked();
        const row = page.locator('.research-houses-private-row');
        await expect(row.locator('.settings-name')).toHaveText('For private use: also pictures without a free licence');
        await expect(row.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await row.click();
        await expect.poll(() => settings).toEqual([{ private: true }]);
        await expect(sw).toBeChecked();
        await poll(page);
        await expect(sw).toBeChecked();
    });
});

test.describe('Looking up a house portrait on a phone (spec 145 T15)', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('the ⋯ sheet lies above the map\'s notice: every item can be clicked (1214 N1)', async ({ page }) => {
        await setup(page, { notFound: true });
        await openPage(page);
        const notice = win(page).locator('.hmap-notice');
        // The map at the bottom of the screen, where the sheet opens
        await expect.poll(async () => {
            await win(page).locator('.pp-body').evaluate(b => { b.scrollTop = b.scrollHeight; });
            const n = (await notice.boundingBox())!;
            return n.y + n.height;
        }).toBeLessThan(850);
        await expect(notice).toBeVisible();
        // The research's opening toast lies over the bottom of the screen too: not this check's concern
        await page.evaluate(() => document.querySelectorAll('.toast').forEach(t => t.remove()));
        await win(page).locator('.pp-more').click();
        const items = win(page).locator('.pp-menu .pp-menu-item:visible');
        await expect(win(page).locator('.pp-menu [data-hp-menu="find-portrait"]')).toBeVisible();
        const covered = await items.evaluateAll(els => els.flatMap(el => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return hit && el.contains(hit) ? [] : [`${el.textContent?.trim()} → ${hit?.className ?? 'nothing'}`];
        }));
        expect(covered).toEqual([]);
        // The overlap was there: the notice sits under the sheet
        const under = await page.evaluate(() => {
            const m = document.querySelector('#house-page-modal .pp-menu')!.getBoundingClientRect();
            const n = document.querySelector('#house-page-modal .hmap-notice')!.getBoundingClientRect();
            return Math.min(m.bottom, n.bottom) - Math.max(m.top, n.top);
        });
        expect(under).toBeGreaterThan(0);
    });
});
