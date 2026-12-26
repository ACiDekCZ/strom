import { test, expect, type Page, type Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, BRIDGE } from './research-bridge.js';

/**
 * An automatic list of houses (spec 202): the open window Lists of the open research's tree shows what the rule gives
 * with what the research knows now; opening it stores nothing and asks the research for nothing. A fake bridge with
 * invented data: the Fíšek family of Bělokamen čp. 16 and 17.
 */

const H16 = 'belokamen|16', H17 = 'belokamen|17';
const row = (no: string, status: string | null) => ({
    id: `A00${no}`, key: `belokamen|${no}`, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: no, persons: 1, years: { from: 1820, to: 1850 },
    state: 'none', task: null, work: null, summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 }, story: { status, task: null },
});

/** The stored houses of the list, the tree's revision and when it was last stored. */
const stored = (page: Page) => page.evaluate(() => {
    const S = window.Strom;
    const l = S.DataManager.getItemLists('houses')[0];
    return JSON.stringify([l.houses, l.updated, S.DataManager.getRevision(), S.TreeManager.getActiveTreeMetadata()?.lastModifiedAt]);
});
/** The house numbers of the rows drawn. */
const shown = (page: Page): Promise<string[]> => page.locator('.pl-item').evaluateAll(els => els.map(e => /1[67](?!\d)/.exec(e.textContent ?? '')?.[0] ?? e.textContent ?? ''));

test('the open window follows the research; opening it stores nothing and asks nothing', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const said = { rev: 'r1', houses: [row('16', 'final'), row('17', null)] };
    const statusHouses = { on: true, rev: said.rev, counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 } };
    await fakeBridge(page, { features: ['house', 'house.storyState'], links: ['send', 'open', 'live', 'app', 'setup'], statusExtra: { houses: statusHouses } });
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, (route: Route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(said) }));
    await openResearch(page);
    await page.evaluate((H17) => {
        const dm = window.Strom.DataManager;
        dm.createItemList({ kind: 'houses', name: 'Se stories', items: [{ house: H17 as never, name: 'House 17' }] });
        const l = dm.getItemLists('houses')[0];
        Object.assign(l, { sort: 'place', custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hHas', p: { what: 'story', have: true } }] } } });
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            const no = p.firstName === 'Josef' ? '16' : p.firstName === 'Jan' ? '17' : '';
            if (no) dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: `čp. ${no}`, birthDate: '1820' } as never);
        }
        window.Strom.UI.dismissUndoToast();
    }, H17);
    await poll(page);
    // The Houses window reads the research's list, as it always does.
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    await expect(page.locator('#houses-modal')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.Strom.DataManager.liveItemList(window.Strom.DataManager.getItemLists('houses')[0]).houses!.map(h => h.house as string))).toEqual([H16]);
    await page.evaluate(() => window.Strom.UI.closeHousesWindow());

    const before = await stored(page);
    const toasts = await page.locator('.toast').allTextContents();
    const asked: string[] = [];
    page.on('request', r => { if (r.url().startsWith(BRIDGE) && (r.method() !== 'GET' || r.url().includes('/houses'))) asked.push(`${r.method()} ${r.url()}`); });
    await page.evaluate(() => window.Strom.UI.showPersonLists({ listId: window.Strom.DataManager.getItemLists('houses')[0].id }));
    await expect.poll(() => shown(page)).toEqual(['16']);
    expect(await stored(page)).toBe(before);
    expect(asked).toEqual([]);

    // The research says another house has a story: the open window shows it, nothing is stored.
    Object.assign(said, { rev: 'r2', houses: [row('16', null), row('17', 'draft')] });
    statusHouses.rev = 'r2';
    await poll(page);
    await expect.poll(() => shown(page)).toEqual(['17']);
    expect(await stored(page)).toBe(before);
    expect(asked.filter(a => !a.startsWith('GET'))).toEqual([]);
    expect(await page.locator('.toast').allTextContents()).toEqual(toasts);

    // An open rule is counted again when the research says more.
    await page.evaluate(() => window.Strom.UI.showNewPersonList({
        kind: 'houses', name: 'Told', custom: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hHas', p: { what: 'story', have: true } }] },
    }));
    const total = page.locator('.pln-total');
    await expect(total).toHaveText('Matching: 1 house');
    Object.assign(said, { rev: 'r3', houses: [row('16', 'final'), row('17', 'draft')] });
    statusHouses.rev = 'r3';
    await poll(page);
    await expect(total).toHaveText('Matching: 2 houses');
    await expect(page.locator('.plr-row .plr-k')).toHaveText('2 houses');
});

test('the surroundings go by the research\'s point of a house: the open rule says it is not known yet, then counts it, and the list follows', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const placed = (no: string, located: boolean) => ({ ...row(no, null), summary: { ...row(no, null).summary, located } });
    const statusHouses = { on: true, rev: 'r1', counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 } };
    await fakeBridge(page, { features: ['house'], links: ['send', 'open', 'live', 'app', 'setup'], statusExtra: { houses: statusHouses } });
    // The results of the houses come only once let go.
    let letGo = (): void => {};
    const gate = new Promise<void>(resolve => { letGo = resolve; });
    const asked: string[] = [];
    await page.route(u => `${u.origin}${u.pathname}`.startsWith(`${BRIDGE}/houses`), async (route: Route) => {
        const key = decodeURIComponent(new URL(route.request().url()).pathname.split('/houses/')[1] ?? '');
        if (!key) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: 'r1', houses: [placed('16', true), placed('17', false)] }) });
        asked.push(key);
        await gate;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...placed(key.split('|')[1], true), numbers: [], location: { lat: 50.19, lon: 14 } }) });
    });
    await openResearch(page);
    await page.evaluate((H17) => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            const no = p.firstName === 'Josef' ? '16' : p.firstName === 'Jan' ? '17' : '';
            if (no) dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: `čp. ${no}`, birthDate: '1820', deathPlace: 'Zálesí' } as never);
        }
        dm.getData().places = { belokamen: { name: 'Bělokamen', lat: 50, lon: 14 }, zalesi: { name: 'Zálesí', lat: 50.2, lon: 14 } } as never;
        dm.createItemList({ kind: 'houses', name: 'Around', items: [{ house: H17 as never, name: 'House 17' }] });
        Object.assign(dm.getItemLists('houses')[0], { sort: 'place', custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hNear', p: { placeKey: 'zalesi', placeName: 'Zálesí', km: 10 } }] } } });
        window.Strom.UI.dismissUndoToast();
    }, H17);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showPersonLists({ listId: window.Strom.DataManager.getItemLists('houses')[0].id }));
    // The last content, until the research says where the house is.
    await expect.poll(() => shown(page)).toEqual(['17']);
    await page.evaluate(() => window.Strom.UI.showNewPersonList({
        kind: 'houses', name: 'Near', custom: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hNear', p: { placeKey: 'zalesi', placeName: 'Zálesí', km: 10 } }] },
    }));
    const hint = page.locator('.plr-row .plr-sx');
    await expect(hint).toBeVisible();
    await expect.poll(() => asked).toEqual([H16]);
    letGo();
    await expect(page.locator('.pln-total')).toHaveText('Matching: 1 house');
    await expect(hint).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect.poll(() => shown(page)).toEqual(['16']);
    expect(asked).toEqual([H16]);
});

test('a list whose content was never known says so, not that its last known content is shown', async ({ page }) => {
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    await fakeBridge(page, { features: ['house', 'house.storyState'], links: ['send', 'open', 'live', 'app', 'setup'] });
    await openResearch(page);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        dm.createItemList({ kind: 'houses', name: 'With research', items: [] });
        Object.assign(dm.getItemLists('houses')[0], { custom: { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hHas', p: { what: 'research', have: true } }] } } });
        window.Strom.UI.dismissUndoToast();
        window.Strom.UI.showPersonLists({ listId: dm.getItemLists('houses')[0].id });
    });
    await expect(page.locator('.pl-empty-text')).toHaveText('Part of the rule is known only from the research; what belongs in the list is not known yet.');
    await expect(page.locator('.pl-sum')).toContainText('The count is not known yet');
    await expect(page.getByText('last known content')).toHaveCount(0);
});
