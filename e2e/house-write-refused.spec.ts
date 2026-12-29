import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, BRIDGE } from './research-bridge.js';

/**
 * A request about houses the research could not write (500 with a technical sentence and a path; 507, its disk full):
 * every place says the app's own words, no path and nothing of unsent edits (but a house's point, which is one); what
 * was typed and chosen stays, a switch is as the research says. A fake bridge with invented data.
 */

const KEY = 'belokamen|16';
const FEATURES = ['house', 'house.material', 'house.auto', 'house.request', 'house.confirm', 'house.story', 'house.takePicture', 'house.findPicture',
    'settings.privatePictures', 'seal.foreign', 'disk.full'];
const PATH = 'no permission to use: /invented/research/tasks.jsonl';
const FAILED = 'The research could not record it.';
const DISK = 'Nothing was written: the disk of the research is full.';
const POINT_DUE = 'The location stays in the tree and goes to the research with the next send.';
const REFUSALS = [
    { name: '500', status: 500, code: 'house.failed', said: FAILED },
    { name: '507', status: 507, code: 'disk.full', said: DISK },
    { name: '507 without its code', status: 507, code: 'x', said: DISK },
] as const;

interface Refused { status: number; code: string; posts: string[] }

async function setup(page: Page): Promise<Refused> {
    const refused: Refused = { status: 500, code: 'house.failed', posts: [] };
    const row = { id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2,
        years: { from: 1820, to: 1850 }, state: 'done', at: '2027-03-12',
        summary: { events: 2, holders: 1, residents: 0, unknown: 0, materials: 0, passed: 0 } };
    await fakeBridge(page, { features: FEATURES, links: ['send', 'open', 'live', 'app', 'setup'], statusExtra: { houses: {
        on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 }, auto: { houses: 1, towns: 1 }, privatePictures: false,
        estimate: { houses: 1, towns: 1, minutes: 50, measured: false, perHouse: { minutes: 30 }, perTown: { minutes: 20 } },
    } } });
    const at = (u: URL): string => `${u.origin}${u.pathname}`;
    await page.route(u => at(u) === `${BRIDGE}/houses` || at(u).startsWith(`${BRIDGE}/houses/`) || at(u) === `${BRIDGE}/settings/pictures`, async (route: Route) => {
        const url = at(new URL(route.request().url()));
        if (route.request().method() === 'POST') {
            refused.posts.push(url.slice(BRIDGE.length));
            await route.fulfill({ status: refused.status, contentType: 'application/json', body: JSON.stringify({ error: PATH, text: PATH, code: refused.code }) });
            return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(url === `${BRIDGE}/houses` ? { rev: 'r1', houses: [row] }
            : { ...row, numbers: [], timeline: [], holders: [], residents: [], maps: [], passed: [], manual: [], unknown: [], archiveOnly: [], sensitive: [],
                same: [], materials: [] }) });
    });
    await openResearch(page);
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 9', deathDate: '1880' } as never);
            }
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
        // čp. 9 joined into čp. 16 by hand: "It is a different house…" has something to take away.
        dm.setHousesUserData({ 'belokamen|16': { merged: ['belokamen|9'] } } as never, 'test');
    });
    await poll(page);
    return refused;
}

const said = (page: Page, text: string) => page.locator('.toast').filter({ hasText: text });

/** Nothing on the page has the research's path nor speaks of unsent edits. */
async function plain(page: Page): Promise<void> {
    await expect(page.locator('body')).not.toContainText('/invented/');
    await expect(page.locator('.toast, .modal-overlay').filter({ hasText: 'wait unsent' })).toHaveCount(0);
}

for (const refusal of REFUSALS) {
    test.describe(`a request about houses refused by ${refusal.name}`, () => {
        test('Attach material: the sentence in the dialog, the text typed stays', async ({ page }) => {
            Object.assign(await setup(page), { status: refusal.status, code: refusal.code });
            await page.evaluate(k => window.Strom.UI.showHouseMaterialDialog(window.Strom.UI.treeHouseOf(k as never)!), KEY);
            const dialog = page.locator('#house-material-modal');
            await dialog.locator('.house-memory').fill('Studna za stodolou.');
            await dialog.getByRole('button', { name: 'Attach', exact: true }).click();
            await expect(dialog.locator('.house-material-err')).toHaveText(refusal.said);
            await expect(dialog.locator('.house-memory')).toHaveValue('Studna za stodolou.');
            await expect(dialog.getByRole('button', { name: 'Attach', exact: true })).toBeEnabled();
            await plain(page);
        });

        test('Research for this tree: House history and pictures for private use, the switches as they were', async ({ page }) => {
            const refused = Object.assign(await setup(page), { status: refusal.status, code: refusal.code });
            await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
            await page.locator('#research-houses-host label').filter({ has: page.locator('#research-houses-on') }).click();
            await page.locator('#confirm-ok-btn').click();
            await expect(page.locator('#research-houses-note')).toHaveText(refusal.said);
            await expect(page.locator('#research-houses-on')).not.toBeChecked();
            await page.locator('#research-houses-host label').filter({ has: page.locator('#research-houses-private') }).click();
            await expect(page.locator('#research-houses-private-note')).toHaveText(refusal.status === 500 ? 'The setting could not be changed.' : DISK);
            await expect(page.locator('#research-houses-private')).not.toBeChecked();
            expect(refused.posts).toEqual(['/houses', '/settings/pictures']);
            await plain(page);
        });

        test('the page and the list: a request, the story, the portrait, the point and "a different house" say it in a toast', async ({ page }) => {
            const refused = Object.assign(await setup(page), { status: refusal.status, code: refusal.code });
            const steps: [string, (k: string) => unknown][] = [
                ['/houses/request', k => window.Strom.UI.houseMoveTop(window.Strom.UI.treeHouseOf(k as never)!)],
                ['/houses/story', k => window.Strom.UI.askHouseStory(window.Strom.UI.treeHouseOf(k as never)!)],
                ['/houses/picture', k => window.Strom.UI.askHousePicture(k as never)],
                ['/houses/picture', k => window.Strom.UI.askHousePortraitFind([k as never])],
                ['/houses/confirm', k => window.Strom.UI.saveHousePoint(window.Strom.UI.treeHouseOf(k as never)!, { lat: 49.6, lng: 15.2 }, 'manual')],
            ];
            // The research's houses read first: the story and the portrait ask by its own house.
            await page.evaluate(() => window.Strom.UI.loadHouseStates());
            expect(await page.evaluate(k => !!window.Strom.UI.houseResearchRow(window.Strom.UI.treeHouseOf(k as never)!), KEY)).toBe(true);
            // Each toast waits for the one before it: what was said is read from the call, the first one also on the screen.
            await page.evaluate(() => {
                window.Strom.UI.dismissUndoToast();
                const w = window as unknown as { said: string[] };
                const show = window.Strom.UI.showToast.bind(window.Strom.UI);
                w.said = [];
                window.Strom.UI.showToast = ((text: string, ...more: []) => { w.said.push(text); return show(text, ...more); }) as never;
            });
            const told = () => page.evaluate(() => (window as unknown as { said: string[] }).said.splice(0));
            for (const [path, step] of steps) {
                refused.posts.length = 0;
                await page.evaluate(step as (k: string) => Promise<void>, KEY);
                // The point is in the tree all the same and waits for a send: said.
                expect(await told(), path).toEqual([path === '/houses/confirm' ? `${refusal.said} ${POINT_DUE}` : refusal.said]);
                expect(refused.posts).toEqual([path]);
            }
            await expect(said(page, refusal.said).first()).toBeVisible();
            await plain(page);
            // Nothing is ever sent from this tree: the point stays in it, no send is promised.
            await page.evaluate(() => {
                const tm = window.Strom.TreeManager;
                tm.patchResearchLink(tm.getActiveTreeId()!, { sendMode: 'off' });
            });
            await page.evaluate(steps.at(-1)![1] as (k: string) => Promise<void>, KEY);
            expect(await told()).toEqual([`${refusal.said} The location stays in the tree.`]);
            // It is there.
            expect(await page.evaluate(k => window.Strom.DataManager.getData().houses?.[k]?.location, KEY)).toMatchObject({ lat: 49.6, lng: 15.2, how: 'manual' });

            await page.evaluate(k => {
                window.Strom.UI.showHousesWindow({});
                window.Strom.UI.showHouseSplitDialog(k as never);
            }, KEY);
            await page.locator('#house-split-modal .house-sub-go').click();
            await expect.poll(told).toEqual([`The answer did not reach the research. ${refusal.said}`]);
            await plain(page);
        });
    });
}
