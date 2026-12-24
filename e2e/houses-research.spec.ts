import { createHash } from 'node:crypto';
import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, fakeMaterial, links, materialFile, materialSha, openResearch, poll, BRIDGE, FakeBridge, FakeMaterial, MATERIAL_FEATURES } from './research-bridge.js';

/**
 * The research's houses in the Houses window (spec 030 §2 K7.5, §7): the state of a house the research lists in
 * its row, in the open row's detail and summed up at its town in Places; refreshed when `/status.houses.rev`
 * changes; a waiting question's "Answer" opens it as an item of "Awaiting action". Without `house` in
 * `/status.features` nothing of the research is drawn. A fake bridge with invented data: the Fíšek family of
 * Bělokamen čp. 16.
 */

const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const HOUSE = ['house', 'house.material', 'house.import'];
const KEY = 'belokamen|16';

interface FakeHouses {
    rev: string;
    rows: Record<string, unknown>[];
    lists: number;
    reads: string[];
    posts: unknown[];
    materials?: Record<string, unknown>[];
    /** Overrides of the house's research (`GET /houses/<key>`), e.g. its timeline and sensitive events. */
    research?: Record<string, unknown>;
    materialReply?: { status: number; contentType: string; body: string };
    /** Keys the research does not know: their `GET /houses/<key>` 404 house.unknown. */
    unknownKeys?: string[];
}

const fakeHouses = (rows: Record<string, unknown>[] = [row()], init: Partial<FakeHouses> = {}): FakeHouses =>
    ({ rev: 'r1', rows, lists: 0, reads: [], posts: [], ...init });

const BATCH_ACCEPTS = {
    sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } },
};

function row(init: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16',
        persons: 2, years: { from: 1820, to: 1850 }, state: 'running', task: 'T0040', work: 'house',
        summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 }, ...init,
    };
}

async function setup(page: Page, opts: { features?: string[]; houses?: FakeHouses; media?: boolean; material?: FakeMaterial } = {}): Promise<{ bridge: FakeBridge; houses: FakeHouses }> {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const houses = opts.houses ?? fakeHouses();
    const bridge = await fakeBridge(page, {
        features: opts.features ?? HOUSE, links: LINKS,
        statusExtra: { houses: { on: true, rev: houses.rev, counts: { done: 0, running: 1, queued: 0, waiting: 0, held: 0 } } },
        waiting: [{ id: 'T0042', what: 'Which house is čp. 16 after the renumbering?', on: 'user', at: '2027-03-19T09:00:00Z' }],
        ...(opts.media ? { accepts: BATCH_ACCEPTS } : {}), ...(opts.material ? { material: opts.material } : {}),
    });
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, async (route: Route) => {
        houses.lists++;
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: houses.rev, houses: houses.rows }) });
    });
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses/`), async (route: Route) => {
        const path = decodeURIComponent(new URL(route.request().url()).pathname.replace(/^.*\/houses\//, ''));
        if (route.request().method() === 'POST' && path === 'material') {
            houses.posts.push(JSON.parse(route.request().postData() ?? 'null'));
            await route.fulfill(houses.materialReply ?? { status: 200, contentType: 'application/json',
                body: JSON.stringify({ house: null, materials: [{ id: 'I0009' }], head: 'a1b2c3d4e5f6', parent: '9b8c7d6e5f40' }) });
            return;
        }
        houses.reads.push(path);
        if (houses.unknownKeys?.includes(path)) {
            await route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ code: 'house.unknown', error: 'Nobody of the tree lived there.' }) });
            return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...row(), ...houses.rows[0], numbers: [], timeline: [], holders: [],
            residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], sensitive: [], same: [], persons: [], materials: houses.materials ?? [],
            ...houses.research }) });
    });
    await openResearch(page, { media: !!opts.media });
    // Josef and his son Jan born in Bělokamen čp. 16: a house of two generations.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820' } as never);
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
    });
    await poll(page);
    return { bridge, houses };
}

/** A new state of the research's houses: a new rev in `/status.houses`, then a poll. */
async function changeHouses(page: Page, bridge: FakeBridge, houses: FakeHouses, rows: Record<string, unknown>[], rev: string): Promise<void> {
    houses.rows = rows;
    houses.rev = rev;
    (bridge.statusExtra!.houses as { rev: string }).rev = rev;
    await poll(page);
}

async function openHouses(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    await expect(page.locator('#houses-modal')).toBeVisible();
}

const houseRow = (page: Page) => page.locator(`#houses-modal .house-row[data-house="${KEY}"]`);
const side = (page: Page) => houseRow(page).locator('.house-side');

/** The toast with `text` is what is seen at its middle: no window lies over it (`toBeVisible` does not see that). */
async function toastOnTop(page: Page, text: string): Promise<void> {
    const toast = page.locator('.toast', { hasText: text });
    await expect(toast).toBeVisible();
    await expect.poll(() => toast.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !!hit && el.contains(hit) && r.bottom <= window.innerHeight && r.top >= 0;
    })).toBe(true);
}

test.describe('Houses: the research\'s state', () => {
    test('A17: a small house beside the number when the house has a picture of its look (house.lookImage); none without it', async ({ page }) => {
        const pic = () => houseRow(page).locator('.house-no .house-look-img');
        const { bridge, houses } = await setup(page, { features: [...HOUSE, 'house.lookImage'], houses: fakeHouses([row({ summary: { ...row().summary as object, look: true, lookImage: true } })]) });
        await openHouses(page);
        await expect(pic()).toHaveCount(1);
        await expect(pic()).toHaveAttribute('role', 'img');
        await expect(pic()).toHaveAttribute('aria-label', 'Picture of the house\'s look');
        await expect(pic()).toHaveAttribute('title', 'Picture of the house\'s look');
        // Muted, no colour of its own.
        expect(await pic().evaluate(el => getComputedStyle(el).color)).toBe(await houseRow(page).locator('.house-no .was, .house-chev').first().evaluate(el => getComputedStyle(el).color));
        await expect(houseRow(page).locator('.house-no b')).toHaveText('čp. 16');
        // The look known only in words, or no picture: no house.
        await changeHouses(page, bridge, houses, [row({ summary: { ...row().summary as object, look: true, lookImage: false } })], 'r2');
        await expect(houseRow(page)).toBeVisible();
        await expect(pic()).toHaveCount(0);
    });

    test('A17: an older research (no house.lookImage, or no field): no house beside the number', async ({ page }) => {
        const { bridge, houses } = await setup(page, { houses: fakeHouses([row({ summary: { ...row().summary as object, lookImage: true } })]) });
        await openHouses(page);
        await expect(side(page).locator('.hs')).toHaveCount(1);
        await expect(houseRow(page).locator('.house-look-img')).toHaveCount(0);
        await changeHouses(page, bridge, houses, [row({ state: 'done' })], 'r2');
        await expect(side(page).locator('.hs[data-state="done"]')).toHaveCount(1);
        await expect(houseRow(page).locator('.house-look-img')).toHaveCount(0);
    });

    test('the row shows the state; a new rev redraws it; waiting → "Answer" opens the question in the overview', { tag: '@smoke' }, async ({ page }) => {
        const { bridge, houses } = await setup(page);
        await openHouses(page);
        await expect(side(page).locator('.hs[data-state="running"]')).toHaveText('being researched');
        await expect(side(page).locator('.hs-pulse')).toHaveCount(1);
        // The same rev again: the list is not read again.
        const lists = houses.lists;
        await poll(page);
        expect(houses.lists).toBe(lists);

        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12' })], 'r2');
        // Researched: a tag with ✓ (aria-hidden) and its day (Milan 27 Nov 2026).
        await expect(side(page).locator('.hs.is-done[data-state="done"]')).toHaveText('✓done 12 Mar 2027');

        await changeHouses(page, bridge, houses, [row({ state: 'queued', work: 'takeover' })], 'r3');
        await expect(side(page).locator('.hs[data-state="takeover"]')).toHaveText('own research waiting to be taken over');
        await expect(side(page).locator('.hs-note')).toHaveText('the agent takes it over in its next session');

        await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
        await expect(side(page).locator('.hs.is-wait')).toHaveText('waiting for an answer');
        const answer = side(page).locator('button.house-answer');
        await expect(answer).toHaveText('Answer');
        // Through the app, no terminal: no mark.
        await expect(side(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The open row's detail says the same.
        await houseRow(page).locator('.house-chev').click();
        await expect(page.locator('#houses-modal .house-detail .house-research .hs.is-wait')).toHaveText('waiting for an answer');
        await answer.click();
        await expect(page.locator('#houses-modal')).toHaveCount(0);
        await expect(page.locator('#research-overview')).toBeVisible();
        await expect(page.locator('#research-overview .research-overview__waiting-item[data-id="T0042"]')).toBeVisible();
    });

    test('a narrow window: a long state wraps in its badge; the number stays on one line and ⋯ at the row\'s right', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await setup(page, { houses: fakeHouses([row({ state: 'queued', work: 'takeover' })]) });
        await openHouses(page);
        await expect(side(page).locator('.hs[data-state="takeover"]')).toBeVisible();
        const no = (await houseRow(page).locator('.house-no b').boundingBox())!;
        expect(no.height).toBeLessThan(26);
        const more = (await houseRow(page).locator('.house-more-btn').boundingBox())!;
        const r = (await houseRow(page).boundingBox())!;
        expect(Math.abs(more.x + more.width - (r.x + r.width))).toBeLessThan(2);
    });

    test('a house the research does not list: "not researched" until the research says it does not know it, then "not known to the research yet" (spec 145 T31 §3.4); "none" shows "not researched"', async ({ page }) => {
        const { bridge, houses } = await setup(page, { houses: fakeHouses([], { unknownKeys: [KEY] }) });
        await openHouses(page);
        await expect(houseRow(page)).toBeVisible();
        // No row of GET /houses: a house of the tree's facts alone as far as the list says (drobnosti 20 Dec 2026).
        await expect(side(page).locator('.hs.is-text[data-state="none"]')).toHaveText('not researched');
        // Its detail asks the research (GET /houses/<key>): 404, it does not know the house.
        await houseRow(page).locator('.house-chev').click();
        await expect(side(page).locator('.hs.is-text[data-state="unknown"]')).toHaveText('not known to the research yet');
        expect(houses.reads).toContain(KEY);
        await houseRow(page).locator('.house-chev').click();
        // A material only, not researched yet.
        await changeHouses(page, bridge, houses, [row({ state: 'none', task: undefined, work: undefined })], 'r2');
        await expect(side(page).locator('.hs.is-text[data-state="none"]')).toHaveText('not researched');
    });

    test('spec 145 T12: an older research (the fields without house.storyState) shows no story or look tags', async ({ page }) => {
        // An older research: the fields come, the feature does not — nothing new.
        const old = await setup(page, { houses: fakeHouses([row({ state: 'done', at: '2027-03-12', story: { status: 'final' }, look: { status: 'known' } })]) });
        await openHouses(page);
        await expect(side(page).locator('.hs.is-done')).toBeVisible();
        await expect(side(page).locator('.hs-more')).toHaveCount(0);
        expect(old.houses.lists).toBeGreaterThan(0);
    });

    test('spec 145 T12: story and look states in the row (house.storyState)', async ({ page }) => {
        const tags = () => side(page).locator('.hs-more .hs.is-muted');
        const { bridge, houses } = await setup(page, {
            features: [...HOUSE, 'house.storyState'],
            houses: fakeHouses([row({ state: 'done', at: '2027-03-12', story: { status: 'final' }, look: { status: 'known' } })]),
        });
        await openHouses(page);
        await expect(tags()).toHaveText(['Story', 'Look']);
        await expect(side(page).locator('.hs-more [data-story="final"]')).toBeVisible();

        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12',
            story: { status: 'draft', task: { state: 'running' } }, look: { status: 'unknown' } })], 'r2');
        await expect(tags()).toHaveText(['Story being written', 'Look – not known']);
        await expect(side(page).locator('.hs-more [data-story="running"] .hs-pulse')).toHaveCount(1);

        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12',
            story: { status: 'draft' }, look: { status: null, task: { state: 'queued' } } })], 'r3');
        await expect(tags()).toHaveText(['Story – draft', 'Look queued']);

        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12',
            story: { status: null, task: { state: 'held' } }, look: { status: 'known', task: { state: 'running' } } })], 'r4');
        await expect(tags()).toHaveText(['Story queued', 'Look being researched']);

        // Nothing written and no task: no tags; the window's filter is unchanged.
        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12', story: { status: null }, look: { status: null } })], 'r5');
        await expect(side(page).locator('.hs.is-done')).toBeVisible();
        await expect(side(page).locator('.hs-more')).toHaveCount(0);
    });

    test('Places: the town\'s houses per state beside "Houses in this town ›"', async ({ page }) => {
        const { bridge, houses } = await setup(page);
        await page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
        const line = page.locator('#places-modal .place-town-house-states[data-town="belokamen"]');
        await expect(line).toHaveText('1 being researched');
        await changeHouses(page, bridge, houses, [row({ state: 'done', at: '2027-03-12' })], 'r2');
        await expect(line).toHaveText('1 done');
    });

    test('"Answer" without following: the question among others of its place opens in Awaiting action, its group unfolded and its detail open (1206)', async ({ page }) => {
        // Three questions of one parish: their group folded until one of them is asked for.
        const group = { key: 'to:Fara Bělokamen', name: 'Fara Bělokamen', kind: 'office' };
        const { bridge, houses } = await setup(page);
        bridge.waiting = [
            { id: 'T0041', what: 'Who held čp. 12 in 1840?', on: 'user', at: '2027-03-19T08:00:00Z', group, actions: ['answer'] },
            { id: 'T0042', what: 'Which house is čp. 16 after the renumbering?', on: 'user', at: '2027-03-19T09:00:00Z', group, actions: ['answer'] },
            { id: 'T0043', what: 'Is the mill čp. 3 the same as čp. 31?', on: 'user', at: '2027-03-19T10:00:00Z', group, actions: ['answer'] },
        ];
        await poll(page);
        await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
        await openHouses(page);
        await side(page).locator('button.house-answer').click();
        await expect(page.locator('#houses-modal')).toHaveCount(0);
        const item = page.locator('#research-overview .research-overview__waiting-item[data-id="T0042"]');
        await expect(item).toBeVisible();
        await expect(item).toHaveClass(/\bis-open\b/);
        await expect(item.locator('.research-overview__waiting-row')).toHaveAttribute('aria-expanded', 'true');
        await expect(item.locator('.research-overview__waiting-row')).toBeFocused();
        // The next status draws the overview anew: the row keeps the focus.
        await poll(page);
        await page.evaluate(() => window.Strom.UI.renderResearchOverview());
        await expect(item.locator('.research-overview__waiting-row')).toBeFocused();
        await expect(item).toBeInViewport();
        // Only that one opened: the others of its place stay closed.
        await expect(page.locator('#research-overview .research-overview__waiting-item.is-open')).toHaveCount(1);
    });

    test('"Answer" of a question dealt with meanwhile: the sentence, the window stays and the house\'s state is read again (1206)', async ({ page }) => {
        const { bridge, houses } = await setup(page);
        await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
        await openHouses(page);
        await expect(side(page).locator('.hs.is-wait')).toHaveText('waiting for an answer');
        // Answered in the terminal: the research's list has the question no more, its houses moved on.
        bridge.waiting = [];
        await poll(page);
        houses.rows = [row({ state: 'running' })];
        houses.rev = 'r5';
        const lists = houses.lists;
        await side(page).locator('button.house-answer').click();
        await expect(page.locator('.toast', { hasText: 'The question has already been dealt with.' })).toBeVisible();
        await expect(page.locator('#houses-modal')).toBeVisible();
        await expect(page.locator('#research-overview')).toHaveCount(0);
        await expect.poll(() => houses.lists).toBeGreaterThan(lists);
        await expect(side(page).locator('.hs[data-state="running"]')).toHaveText('being researched');
    });

    test('"Answer" while the research does not run: the sentence why, the window stays, no overview (1206)', async ({ page }) => {
        const { bridge, houses } = await setup(page);
        await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
        await openHouses(page);
        bridge.down = true;
        await poll(page);
        await side(page).locator('button.house-answer').click();
        await expect(page.locator('.toast', { hasText: 'The research is not running: the question can be opened once it runs.' })).toBeVisible();
        await expect(page.locator('#houses-modal')).toBeVisible();
        await expect(page.locator('#research-overview')).toHaveCount(0);
    });

    test('"Answer" on the house\'s page and in the map\'s bubble: the question opens in Awaiting action; dealt with, the page stays with the sentence (1206)', async ({ page }) => {
        const { bridge, houses } = await setup(page);
        await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
        const item = page.locator('#research-overview .research-overview__waiting-item[data-id="T0042"]');
        // The house's page.
        await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
        const hp = page.locator('#house-page-modal');
        await hp.locator('.house-answer').click();
        await expect(hp).toHaveCount(0);
        await expect(item).toHaveClass(/\bis-open\b/);
        await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        await expect(page.locator('#research-overview')).toBeHidden();
        // The map's bubble of the house (its click handler over the bubble's markup).
        const opened = await page.evaluate((k) => {
            const ui = window.Strom.UI as unknown as { mapTreeHouse(id: string): unknown; mapHouseBubbleHtml(h: unknown, all: boolean): string; mapHouseBubbleClick(t: HTMLElement): boolean };
            const house = ui.mapTreeHouse(k);
            if (!house) return null;
            const box = document.createElement('div');
            box.innerHTML = ui.mapHouseBubbleHtml(house, false);
            const btn = box.querySelector<HTMLElement>('.house-answer');
            return btn ? ui.mapHouseBubbleClick(btn) : null;
        }, KEY);
        expect(opened).toBe(true);
        await expect(item).toHaveClass(/\bis-open\b/);
        await page.evaluate(() => window.Strom.UI.closeResearchOverview());
        // Dealt with meanwhile: the page stays, the sentence says so.
        bridge.waiting = [];
        await poll(page);
        await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
        await hp.locator('.house-answer').click();
        await expect(page.locator('.toast', { hasText: 'The question has already been dealt with.' })).toBeVisible();
        await expect(hp).toBeVisible();
        await expect(page.locator('#research-overview')).toBeHidden();
    });

    for (const width of [1440, 1024, 390]) {
        test(`"Answer" on the house's page at ${width}: the sentence stands over the page, not under it (1206)`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            const { bridge, houses } = await setup(page);
            await changeHouses(page, bridge, houses, [row({ state: 'waiting', question: { id: 'T0042', text: 'Which house is čp. 16 after the renumbering?' } })], 'r4');
            const hp = page.locator('#house-page-modal');
            // Dealt with meanwhile.
            bridge.waiting = [];
            await poll(page);
            await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
            await hp.locator('.house-answer').click();
            await expect(hp).toBeVisible();
            await toastOnTop(page, 'The question has already been dealt with.');
            // The research not running.
            bridge.waiting = [{ id: 'T0042', what: 'Which house is čp. 16 after the renumbering?', on: 'user', at: '2027-03-19T09:00:00Z' }];
            bridge.down = true;
            await poll(page);
            await hp.locator('.house-answer').click();
            await expect(hp).toBeVisible();
            await toastOnTop(page, 'The research is not running: the question can be opened once it runs.');
        });
    }

    test('without the feature house: no state, no column, no request for the list', async ({ page }) => {
        const { houses } = await setup(page, { features: ['census'] });
        await openHouses(page);
        await expect(houseRow(page)).toBeVisible();
        await expect(page.locator('#houses-modal .house-side, #houses-modal .hs')).toHaveCount(0);
        await houseRow(page).locator('.house-chev').click();
        await expect(page.locator('#houses-modal .house-research')).toHaveCount(0);
        expect(houses.lists).toBe(0);
        await page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
        await expect(page.locator('#places-modal .place-town-houses[data-town="Bělokamen"]')).toBeVisible();
        await expect(page.locator('#places-modal .place-town-house-states')).toHaveCount(0);
    });
});

const material = (page: Page) => page.locator('#house-material-modal');

async function openAttach(page: Page): Promise<void> {
    await houseRow(page).locator('.house-more-btn').click();
    await page.getByRole('menuitem', { name: 'Attach material…' }).click();
    await expect(material(page).locator('h2')).toHaveText('Attach material to the house');
}

test.describe('Houses: the house\'s portrait in the list (spec 145 T14 §7)', () => {
    const SHA = 'c3'.repeat(32);
    const PICTURE = { features: [...HOUSE, 'house.lookImage', 'house.picture'],
        houses: fakeHouses([row({ state: 'done', summary: { ...row().summary as object, lookImage: true, picture: { file: 'I0007', sha: SHA, at: '2027-03-02T10:00:00Z' } } })]) };
    const lamp = () => (page: Page) => houseRow(page).locator('.house-look-img');
    /** The house's portrait written as a cut in the app would write it (a square JPEG), the list told of it. */
    const givePortrait = (page: Page) => page.evaluate((k) => {
        const c = document.createElement('canvas');
        c.width = c.height = 64;
        const g = c.getContext('2d')!;
        g.fillStyle = '#b9a27a';
        g.fillRect(0, 0, 64, 64);
        const dm = window.Strom.DataManager;
        const before = dm.getData().houses?.[k] ?? {};
        dm.setHouseUserData(k as never, { ...before, portrait: c.toDataURL('image/jpeg', 0.8) } as never, 'Bělokamen čp. 16');
        window.Strom.UI.housesListPortraitChanged(k as never);
    }, KEY);
    const height = (page: Page) => houseRow(page).evaluate(el => el.getBoundingClientRect().height);

    for (const width of [1440, 390]) {
        test(`${width}: the thumbnail column only with a portrait in the list, the row as high as before; the little house only without the portrait`, async ({ page }) => {
            await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
            await setup(page, PICTURE);
            await openHouses(page);
            // With house.picture the little house speaks of the research's photo.
            await expect(lamp()(page)).toHaveAttribute('aria-label', 'Photo of the house in the research');
            await expect(page.locator('#houses-modal .houses-modal')).not.toHaveClass(/houses-pics/);
            await expect(houseRow(page).locator('.house-pic')).toHaveCount(0);
            const before = await height(page);
            await givePortrait(page);
            await expect(page.locator('#houses-modal .houses-modal')).toHaveClass(/houses-pics/);
            const pic = houseRow(page).locator('.house-pic');
            await expect(pic.locator('img')).toBeVisible();
            await expect(pic).toHaveAttribute('title', 'House portrait');
            const box = (await pic.boundingBox())!;
            expect(Math.round(box.width)).toBe(width === 390 ? 28 : 32);
            expect(Math.round(box.height)).toBe(width === 390 ? 28 : 32);
            // The portrait replaces the little house.
            await expect(lamp()(page)).toHaveCount(0);
            expect(Math.abs(await height(page) - before)).toBeLessThan(0.5);
            // Nothing wider than the window, nothing over the number or the name.
            const content = page.locator('#houses-modal .modal-content');
            expect(await content.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
            expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
            // The phone's .house-main is display: contents: its parts are the row's cells.
            const others = await Promise.all(['.house-no', '.house-main .per', '.house-main .seq', '.house-side']
                .map(sel => houseRow(page).locator(sel).first().boundingBox()));
            expect(others.filter(Boolean).length).toBeGreaterThanOrEqual(3);
            for (const other of others) {
                if (!other) continue;
                const apart = box.x + box.width <= other.x + 0.5 || other.x + other.width <= box.x + 0.5
                    || box.y + box.height <= other.y + 0.5 || other.y + other.height <= box.y + 0.5;
                expect(apart).toBe(true);
            }
            // A click on the thumbnail opens the row as a click on the row does.
            await pic.click();
            await expect(houseRow(page)).toHaveClass(/\bopen\b/);
        });
    }

    test('an older research (house.lookImage only): its little house as before, beside a portrait too', async ({ page }) => {
        await setup(page, { features: [...HOUSE, 'house.lookImage'], houses: fakeHouses([row({ summary: { ...row().summary as object, lookImage: true } })]) });
        await openHouses(page);
        await expect(lamp()(page)).toHaveAttribute('aria-label', 'Picture of the house\'s look');
        await givePortrait(page);
        await expect(houseRow(page).locator('.house-pic img')).toBeVisible();
        await expect(lamp()(page)).toHaveCount(1);
    });
});

test.describe('Houses: material of a house', () => {
    test('Link to… a house: the research\'s file attached with houses/material, then among the house\'s materials (1128)', async ({ page }) => {
        const archive = fakeMaterial({ files: [materialFile(1, { title: 'Křest na faře' })], batches: [], people: {} });
        const { houses } = await setup(page, { media: true, material: archive, features: [...HOUSE, ...MATERIAL_FEATURES] });
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile', { hasText: 'Křest na faře' }).click();
        await page.locator('#image-viewer-panel .mv-act[data-action="attach"]').click();
        const dialog = page.locator('.mdlg-overlay .mdlg');
        await dialog.locator('.mdlg-seg [data-target="house"]').click();
        await expect(dialog.locator('.mdlg-note')).toHaveText('The research keeps the file as material of the house; the tree stays as it is.');
        await expect(dialog.locator('.mdlg-attach-arch')).toBeHidden();
        await dialog.locator('.mdlg-attach-search').fill('16');
        await dialog.locator('.mdlg-radio', { hasText: 'Bělokamen čp. 16' }).click();
        // What the research answers after the POST: the file among the house's materials, counted in its row.
        houses.materials = [{ id: 'I0001', kind: 'photo', title: 'Křest na faře', at: '2027-03-20', file: 'scan-1.jpg' }];
        houses.rows = [row({ summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 1, passed: 0 } })];
        await dialog.locator('.mdlg-foot .mdlg-btn.is-primary').click();
        await expect(dialog).toHaveCount(0);
        await expect.poll(() => houses.posts).toEqual([{ house: KEY, files: ['I0001'] }]);
        await expect(page.locator('.toast', { hasText: 'Attached to the house Bělokamen' })).toBeVisible();
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        await expect(page.locator('#houses-modal .house-detail .house-research .house-mat', { hasText: 'Křest na faře' })).toBeVisible();
    });

    test('Where used: the houses a file is material of, "House Bělokamen čp. 16" into its page (material.houses, 1128)', async ({ page }) => {
        const archive = fakeMaterial({ files: [
            materialFile(1, { title: 'Křest na faře', houses: [{ id: 'A0001', key: KEY }, { key: 'lhota|9' }] }),
            materialFile(2, { title: 'Dopis z Lhoty' }),
        ], batches: [], people: {} });
        await setup(page, { material: archive, houses: fakeHouses([row(), row({ id: 'A0002', key: 'lhota|9', place: { key: 'lhota', name: 'Lhota' }, house: '9' })]),
            features: [...HOUSE, ...MATERIAL_FEATURES, 'material.houses'] });
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile', { hasText: 'Křest na faře' }).click();
        const uses = page.locator('#image-viewer-panel .mv-uses');
        await expect(uses.locator('.mv-uses-count')).toHaveText('2 places');
        await expect(uses.locator('.mv-use-type')).toHaveText(['House', 'House']);
        // The tree's house a link; one only the research has, its row's text.
        const link = uses.locator('.mv-use-link[data-use="house"]');
        await expect(link).toHaveText('Bělokamen čp.\u00a016');
        await expect(uses.locator('.mv-use-text[data-use="house"]')).toHaveText('Lhota 9');
        await expect(uses.locator('.mv-uses-none')).toHaveCount(0);
        await link.click();
        await expect(page.locator('#image-viewer')).toBeHidden();
        await expect(page.locator('#house-page-modal')).toBeVisible();
        await expect(page.locator('#house-page-modal')).toContainText('Bělokamen');
    });

    test('the list\'s House column after People: the houses named (several with a comma), "—" without; sorted by it; hidden at 1024 (1216)', async ({ page }) => {
        const archive = fakeMaterial({ files: [
            materialFile(1, { title: 'Křest na faře', houses: [{ id: 'A0001', key: KEY }, { key: 'lhota|9' }] }),
            materialFile(2, { title: 'Dopis z Lhoty' }),
            materialFile(3, { title: 'Stodola u Prouzalů', houses: [{ key: 'lhota|9' }] }),
        ], batches: [], people: {} });
        await page.setViewportSize({ width: 1440, height: 900 });
        await setup(page, { material: archive, houses: fakeHouses([row(), row({ id: 'A0002', key: 'lhota|9', place: { key: 'lhota', name: 'Lhota' }, house: '9' })]),
            features: [...HOUSE, ...MATERIAL_FEATURES, 'material.houses'] });
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        const win = page.locator('#materials-modal');
        await win.locator('[data-mw="view-list"]').click();
        const head = win.locator('.mw-lhead');
        await expect(head.locator('[role="columnheader"]')).toHaveText(['Title', 'Kind', 'Date', 'People', 'House', 'Source', 'In the tree', 'Used']);
        const house = (title: string) => win.locator('.mw-canvas .mw-li', { hasText: title }).locator('.mw-li-house');
        await expect(house('Křest na faře')).toHaveText(/^Bělokamen čp.\s16, Lhota 9$/);
        await expect(house('Stodola u Prouzalů')).toHaveText('Lhota 9');
        await expect(house('Dopis z Lhoty')).toHaveText('—');
        await expect(house('Dopis z Lhoty')).toHaveClass(/is-none/);
        // People and House side by side, House before Source.
        const row1 = win.locator('.mw-canvas .mw-li', { hasText: 'Křest na faře' });
        const [p, hs, src] = await Promise.all(['.mw-li-persons', '.mw-li-house', '.mw-li-source'].map(sel => row1.locator(sel).boundingBox()));
        expect(hs!.x).toBeGreaterThan(p!.x + p!.width - 1);
        expect(src!.x).toBeGreaterThan(hs!.x + hs!.width - 1);
        const titles = () => win.locator('.mw-canvas .mw-li .mw-li-title').allTextContents();
        await head.locator('.mw-lh-house button').click();
        await expect(head.locator('.mw-lh-house')).toHaveAttribute('aria-sort', 'ascending');
        expect(await titles()).toEqual(['Křest na faře', 'Stodola u Prouzalů', 'Dopis z Lhoty']);
        await head.locator('.mw-lh-house button').click();
        expect(await titles()).toEqual(['Stodola u Prouzalů', 'Křest na faře', 'Dopis z Lhoty']);
        const over = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#materials-modal .mw-lh, #materials-modal .mw-li')]
            .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
        expect(await over()).toEqual([]);
        if (process.env.PR_SNAPS) await page.screenshot({ path: `${process.env.PR_SNAPS}/S1216-house-column-1440.png` });
        // Narrower: the column goes as the other less needed ones.
        await page.setViewportSize({ width: 1024, height: 768 });
        await expect(head.locator('.mw-lh-house')).toBeHidden();
        await expect(house('Křest na faře')).toBeHidden();
        expect(await over()).toEqual([]);
        if (process.env.PR_SNAPS) await page.screenshot({ path: `${process.env.PR_SNAPS}/S1216-house-column-1024.png` });
    });

    test('Where used of an older research (no material.houses): no house, as before', async ({ page }) => {
        const archive = fakeMaterial({ files: [materialFile(1, { title: 'Křest na faře', houses: [{ id: 'A0001', key: KEY }] })], batches: [], people: {} });
        await setup(page, { material: archive, features: [...HOUSE, ...MATERIAL_FEATURES] });
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile', { hasText: 'Křest na faře' }).click();
        const uses = page.locator('#image-viewer-panel .mv-uses');
        await expect(uses.locator('.mv-uses-none')).toHaveText(/^Not in the tree yet\./);
        await expect(uses.locator('[data-use="house"]')).toHaveCount(0);
    });

    test('Link to… without house.material: no House tab', async ({ page }) => {
        const archive = fakeMaterial({ files: [materialFile(1, { title: 'Křest na faře' })], batches: [], people: {} });
        await setup(page, { media: true, material: archive, features: ['house', ...MATERIAL_FEATURES] });
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await page.locator('#materials-modal .mw-canvas .mw-tile', { hasText: 'Křest na faře' }).click();
        await page.locator('#image-viewer-panel .mv-act[data-action="attach"]').click();
        const dialog = page.locator('.mdlg-overlay .mdlg');
        await expect(dialog.locator('.mdlg-seg [data-target="source"]')).toBeVisible();
        await expect(dialog.locator('.mdlg-seg [data-target="house"]')).toHaveCount(0);
    });

    test('⋯ "Attach material…": a memory without the witness\'s consent goes as family memory, no mark; then with it', async ({ page }) => {
        const { houses } = await setup(page);
        await openHouses(page);
        await openAttach(page);
        await expect(material(page).locator('.house-sub-sub')).toHaveText('Bělokamen čp. 16');
        // The consent: its hint stands beside the box, under its label (not under the box).
        const box = (await material(page).locator('.house-witness-consent').boundingBox())!;
        const hint = (await material(page).locator('.house-consent .sub').boundingBox())!;
        expect(hint.x).toBeGreaterThan(box.x + box.width);
        await expect(material(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        const go = material(page).getByRole('button', { name: 'Attach', exact: true });
        await expect(go).toBeDisabled();
        await material(page).locator('.house-memory').fill('U Prouzalů se říkalo podle starého hospodáře.');
        await material(page).locator('.house-witness').fill('Libuše Kvitelková');
        await expect(material(page).locator('.house-consent')).toContainText('unticked, the source is “family memory” without a name');
        await go.click();
        await expect(material(page)).toHaveCount(0);
        await expect(page.locator('.toast', { hasText: 'Attached to the house.' })).toBeVisible();
        expect(houses.posts).toEqual([{ house: KEY, memory: { text: 'U Prouzalů se říkalo podle starého hospodáře.', witnessConsent: false } }]);

        await openAttach(page);
        await material(page).locator('.house-memory').fill('Studna za stodolou.');
        await material(page).locator('.house-witness').fill('Libuše Kvitelková');
        await material(page).locator('.house-witness-consent').check();
        await material(page).locator('.house-farm-name').fill('U Prouzalů');
        await material(page).getByRole('button', { name: 'Attach', exact: true }).click();
        await expect(material(page)).toHaveCount(0);
        expect(houses.posts[1]).toEqual({ house: KEY, memory: { text: 'Studna za stodolou.', witness: 'Libuše Kvitelková', witnessConsent: true }, name: 'U Prouzalů' });
    });

    test('a town without a place in the research: the sentence in the dialog, which stays open', async ({ page }) => {
        const houses = fakeHouses([row()], { materialReply: { status: 400, contentType: 'application/json',
            body: JSON.stringify({ error: 'the town has no place', code: 'house.body', reasonCode: 'house.town' }) } });
        await setup(page, { houses });
        await openHouses(page);
        await openAttach(page);
        await material(page).locator('.house-memory').fill('Podle hospodáře.');
        await material(page).getByRole('button', { name: 'Attach', exact: true }).click();
        await expect(material(page).locator('.house-material-err')).toHaveText('The research has no record of this town yet; material can be attached once the town is among its places.');
        await expect(material(page).getByRole('button', { name: 'Attach', exact: true })).toBeEnabled();
    });

    test('the open row: its materials, "Attach material…" and "Take over research from a file…" with the terminal mark (do=import)', async ({ page }) => {
        const houses = fakeHouses([row({ state: 'done', at: '2027-03-12', summary: { events: 2, holders: 1, residents: 0, unknown: 0, materials: 2, passed: 0 } })], {
            materials: [
                { id: 'I0003', kind: 'own-research', title: 'reserse-cp16.md', at: '2027-03-01', file: 'reserse-cp16.md' },
                { id: 'I0004', kind: 'memory', title: 'U Prouzalů se říkalo podle hospodáře', at: '2027-03-02' },
            ],
        });
        await setup(page, { houses });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        const detail = page.locator('#houses-modal .house-detail .house-research');
        await expect(detail.locator('.house-mat')).toHaveCount(2);
        expect(houses.reads).toEqual([KEY]);
        await expect(detail.locator('.house-mat').nth(0)).toContainText('Own research · 1 Mar 2027');
        await expect(detail.locator('.house-mat').nth(1)).toContainText('family memory · witness not named');
        const imp = detail.locator('button.house-import');
        await expect(imp).toContainText('Take over research from a file…');
        await expect(imp.locator('.research-open-mark')).toHaveCount(1);
        await expect(detail.locator('.house-research-note')).toHaveText('The text is saved unchanged as house material, and the agent turns it into the house history without a new search.');
        await expect(detail.locator('button.house-attach .research-open-mark')).toHaveCount(0);
        await imp.click();
        await expect.poll(() => links(page)).toContainEqual(expect.stringMatching(/[?&]do=import\b/));
        await detail.locator('button.house-attach').click();
        await expect(material(page)).toBeVisible();
    });

    test('the open row: a photo among its materials shows its preview in the square instead of ▣; one without its file keeps ▣ (spec 145 T15, 1214)', async ({ page }) => {
        const photo = materialFile(11, { name: 'I0011-ortho-cp16.jpg', title: 'Pohled na dům z mapy' });
        const gone = materialSha('I0012');
        const houses = fakeHouses([row({ state: 'done', at: '2027-03-12', summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 2, passed: 0 } })], {
            materials: [
                { id: 'I0011', kind: 'file', title: 'Pohled na dům z mapy', at: '2027-03-05', file: 'inputs/I0011-ortho-cp16.jpg', sha: photo.sha, mime: 'image/jpeg' },
                { id: 'I0012', kind: 'file', title: 'Dům kolem 1930', at: '2027-03-06', file: 'inputs/I0012-dum-1930.jpg', sha: gone, mime: 'image/jpeg' },
            ],
        });
        const material = fakeMaterial({ files: [photo] });
        await setup(page, { features: [...HOUSE, ...MATERIAL_FEATURES], houses, material });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        const mats = page.locator('#houses-modal .house-detail .house-research .house-mat');
        await expect(mats).toHaveCount(2);
        const img = mats.nth(0).locator('.ic.ic--img img');
        await expect(img).toBeVisible();
        await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
        await expect(mats.nth(0).locator('.ic')).not.toContainText('▣');
        // The square stays the size it was (34 px), the picture fills it.
        const box = await mats.nth(0).locator('.ic').boundingBox();
        expect(Math.round(box!.width)).toBe(34);
        expect(Math.round(box!.height)).toBe(34);
        await expect.poll(() => material.thumbAsks).toEqual(expect.arrayContaining([`${photo.sha}@128`, `${gone}@128`]));
        await expect(mats.nth(1).locator('.ic')).toHaveText('▣');
        await expect(mats.nth(1).locator('img')).toHaveCount(0);
    });

    test('a photo among the materials without the research\'s previews and its file not to be had: ▣', async ({ page }) => {
        const houses = fakeHouses([row({ state: 'done', summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 1, passed: 0 } })], {
            materials: [{ id: 'I0011', kind: 'file', title: 'Pohled na dům z mapy', file: 'inputs/I0011-ortho-cp16.jpg', sha: materialSha('I0011'), mime: 'image/jpeg' }],
        });
        await setup(page, { houses });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        const ic = page.locator('#houses-modal .house-detail .house-mat .ic');
        await expect(ic).toHaveText('▣');
        await expect(ic.locator('img')).toHaveCount(0);
    });

    test('without house.material and house.import: no attach, no take-over', async ({ page }) => {
        await setup(page, { features: ['house'] });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        await expect(page.locator('#houses-modal .house-attach, #houses-modal .house-import')).toHaveCount(0);
        await houseRow(page).locator('.house-more-btn').click();
        await expect(page.getByRole('menuitem', { name: 'Attach material…' })).toHaveCount(0);
    });

    test('files go the usual way: a batch of the house (batch/<id>/done with house)', async ({ page }) => {
        const { bridge } = await setup(page, { media: true });
        await openHouses(page);
        await openAttach(page);
        await material(page).locator('.house-files-input').setInputFiles([
            { name: 'dum-1930.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('obrazek domu') },
        ]);
        await expect(material(page).locator('.house-file')).toHaveCount(1);
        await expect(material(page).locator('.house-file .n')).toHaveText('dum-1930.jpg');
        await expect(material(page).locator('.house-files-note')).toHaveText('1 file goes to the research as a house batch.');
        // With files the button says it goes on (the batch's wizard); without them again "Attach" (question 10).
        await expect(material(page).getByRole('button', { name: 'Attach', exact: true })).toHaveCount(0);
        await material(page).locator('.house-file-x').click();
        await expect(material(page).getByRole('button', { name: 'Attach', exact: true })).toBeVisible();
        await material(page).locator('.house-files-input').setInputFiles([
            { name: 'dum-1930.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('obrazek domu') },
        ]);
        await material(page).getByRole('button', { name: 'Attach and continue…', exact: true }).click();
        const dialog = page.locator('#batch-modal');
        await expect(dialog.locator('.batch-step.is-active')).toHaveText('Review');
        await dialog.locator('[data-act="next"]').click();
        await dialog.getByRole('button', { name: /^Send/ }).click();
        await expect.poll(() => bridge.batchDone?.length ?? 0).toBe(1);
        expect(bridge.batchDone![0].body).toMatchObject({ house: KEY });
    });

    test('a file the research has already: attached to the house on its own, the end names it and opens Materials on it (1128)', async ({ page }) => {
        const buffer = Buffer.from('obrazek domu');
        const sha = createHash('sha256').update(buffer).digest('hex');
        const archive = fakeMaterial({ files: [materialFile(126, { title: 'Stavení v roce 1930' }), materialFile(1, { title: 'Jiný snímek' })], batches: [], people: {} });
        const { bridge, houses } = await setup(page, { media: true, material: archive, features: [...HOUSE, 'media.known', ...MATERIAL_FEATURES] });
        bridge.mediaKnown.set(sha, 'I0126');
        await openHouses(page);
        await openAttach(page);
        await material(page).locator('.house-files-input').setInputFiles([{ name: 'dum-1930.jpg', mimeType: 'image/jpeg', buffer }]);
        await material(page).getByRole('button', { name: 'Attach and continue…', exact: true }).click();
        const dialog = page.locator('#batch-modal');
        await dialog.locator('[data-act="next"]').click();
        await dialog.getByRole('button', { name: /^Send/ }).click();
        // Never part of the batch, so the house gets it on its own.
        await expect.poll(() => houses.posts).toEqual([{ house: KEY, files: ['I0126'] }]);
        await expect(dialog.locator('.batch-confirm-title')).toHaveText('✓ Already in Materials');
        await expect(dialog.locator('.batch-had-one')).toHaveText('This file is in Materials already: “Stavení v roce 1930”.');
        await expect(dialog.locator('p.batch-had-house')).toHaveText('Attached to the house Bělokamen čp. 16.');
        await expect(dialog).not.toContainText('Received');
        await dialog.getByRole('button', { name: 'Open in Materials', exact: true }).click();
        const win = page.locator('#materials-modal');
        await expect(win).toBeVisible();
        await expect(win.locator('.mw-tile', { hasText: 'Stavení v roce 1930' })).toBeVisible();
        await expect(win.locator('.mw-tile', { hasText: 'Jiný snímek' })).toHaveCount(0);
        await expect(win.locator('.mw-chip.is-active', { hasText: 'Files: 1' })).toBeVisible();
    });
});

test.describe('Houses: protection in outputs', () => {
    test('a sensitive event of the research: hidden in outputs, Show / Hide in outputs, undo reverts', async ({ page }) => {
        const houses = fakeHouses([row({ state: 'done', at: '2027-03-12', summary: { events: 2, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 } })], {
            research: {
                timeline: [
                    { id: 'e1', kind: 'built', date: '1830', text: 'Stavení postaveno', sources: [] },
                    { id: 'e9', kind: 'other', date: '1948', text: 'Konfiskace statku', sources: [] },
                ],
                sensitive: ['e9'],
            },
        });
        await setup(page, { houses });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        const sens = page.locator('#houses-modal .house-detail .house-sensitive');
        const ev = sens.locator('.house-sens[data-event="e9"]');
        await expect(sens.locator('.house-sens')).toHaveCount(1);
        await expect(ev.locator('.t')).toHaveText('1948 · Konfiskace statkuhidden in outputs');
        await expect(sens.locator('.house-hidden-summary')).toContainText('In outputs (HTML, book)');
        await ev.getByRole('button', { name: 'Show in outputs' }).click();
        await expect(ev.locator('.s')).toHaveCount(0);
        await expect(ev.getByRole('button', { name: 'Hide in outputs' })).toBeFocused();
        expect(await page.evaluate(k => window.Strom.DataManager.getData().houses?.[k]?.revealInOutputs, KEY)).toEqual(['e9']);
        await page.evaluate(() => window.Strom.UI.performUndo());
        await expect(ev.getByRole('button', { name: 'Show in outputs' })).toBeVisible();
        expect(await page.evaluate(k => window.Strom.DataManager.getData().houses?.[k]?.revealInOutputs ?? null, KEY)).toBeNull();
        await ev.getByRole('button', { name: 'Show in outputs' }).click();
        await ev.getByRole('button', { name: 'Hide in outputs' }).click();
        await expect(ev.locator('.s')).toHaveText('hidden in outputs');
    });

    test('without sensitive events from the research: nothing about outputs', async ({ page }) => {
        const houses = fakeHouses([row({ state: 'done', summary: { events: 1, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 } })], {
            research: { timeline: [{ id: 'e1', kind: 'built', date: '1830', text: 'Stavení postaveno', sources: [] }] },
        });
        await setup(page, { houses });
        await openHouses(page);
        await houseRow(page).locator('.house-chev').click();
        await expect.poll(() => houses.reads).toEqual([KEY]);
        await expect(page.locator('#houses-modal .house-sensitive, #houses-modal .house-reveal')).toHaveCount(0);
    });
});
