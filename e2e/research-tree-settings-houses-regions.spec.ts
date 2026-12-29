import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, BRIDGE, FakeBridge } from './research-bridge.js';

/**
 * "Sources for houses" in Research for this tree (spec 209 K5.1, K5.2): the row under House history, on or off, only
 * with the research's `house.regions`; its window ticks the regions without sources, sends only those chosen
 * (`POST /houses/regions`), opens no terminal, and keeps the choice when refused. A fake bridge with invented data.
 */

const FEATURES = ['house', 'house.material', 'house.auto', 'house.request', 'house.regions', 'seal.foreign', 'disk.full'];

type Region = Record<string, unknown> & { key: string; state: string };
const BOHEMIA: Region = { key: 'cz-bohemia', name: 'Bohemia', houses: 12, towns: 4, state: 'found', base: 'list', at: '2026-01-03' };
const MORAVIA: Region = { key: 'cz-moravia', name: 'Moravia', houses: 5, towns: 2, state: 'none', base: 'list' };
const GALICIA: Region = { key: 'pl-galicia', name: 'Galicia', houses: 1, towns: 1, state: 'none', base: 'guide' };
const SAXONY: Region = { key: 'de-saxony', name: 'Saxony', houses: 3, towns: 1, state: 'queued', base: 'guide' };
const UPDATED: Region = { ...BOHEMIA, key: 'cz-silesia', name: 'Silesia', refreshing: true };

const regions = (rev: string, items: Region[], unknown = { houses: 0, towns: 0 }) => ({ rev, items, unknown, estimate: { minutes: 20, measured: false } });
const houses = (on: boolean, r?: unknown) => ({ on, rev: 'h1', counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 }, ...(r ? { regions: r } : {}) });

interface Fake { bridge: FakeBridge; posts: { regions: string[] }[]; replies: { status: number; body: unknown }[] }

async function setup(page: Page, said: Record<string, unknown>, features = FEATURES): Promise<Fake> {
    await page.clock.setFixedTime(new Date('2026-11-20T10:30:00Z'));
    const bridge = await fakeBridge(page, { features, statusExtra: { houses: said } });
    const fake: Fake = { bridge, posts: [], replies: [] };
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses/regions`, async (route: Route) => {
        fake.posts.push(JSON.parse(route.request().postData() ?? 'null') as { regions: string[] });
        const r = fake.replies.shift()!;
        await route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.body) });
    });
    await openResearch(page);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
    return fake;
}

const row = (page: Page) => page.locator('#research-houses-regions');
const status = (page: Page) => page.locator('#research-houses-regions-st');
const opener = (page: Page) => page.locator('#research-houses-regions-open');
const win = (page: Page) => page.locator('#research-house-regions-modal');
const box = (page: Page, key: string) => win(page).locator(`[data-region="${key}"]`);
const go = (page: Page) => page.locator('#house-regions-go');
const ok = (body: Record<string, unknown>) => ({ status: 200, body: { queued: [], alive: [], head: 'a'.repeat(40), parent: 'b'.repeat(40), ...body } });

test.describe('Sources for houses: Research for this tree', () => {
    test('house history off: the row, the regions without sources ticked, only those chosen queued, no terminal', { tag: '@smoke' }, async ({ page }) => {
        const fake = await setup(page, houses(false, regions('r1', [BOHEMIA, MORAVIA, GALICIA], { houses: 2, towns: 1 })));
        await expect(page.locator('#research-houses-on')).not.toBeChecked();
        await expect(status(page)).toHaveText('Bohemia found 3 Jan · Moravia default for now · Galicia default for now');
        await expect(opener(page).locator('.research-ai-badge')).toHaveCount(1);
        await expect(opener(page).locator('.research-open-mark')).toHaveCount(0);

        await opener(page).click();
        await expect(box(page, 'cz-bohemia')).not.toBeChecked();
        await expect(box(page, 'cz-moravia')).toBeChecked();
        await expect(box(page, 'pl-galicia')).toBeChecked();
        await expect(page.locator('#house-regions-sum')).toHaveText('2 tasks, one per region · about 40 min of agent work · uses the AI subscription');
        await expect(page.locator('#house-regions-queue')).toHaveText('The tasks go to the top of the research queue and wait for its next run; nothing starts right away.');
        await expect(page.locator('#house-regions-off')).toBeVisible();
        await expect(page.locator('#house-regions-unknown')).toHaveText('2 houses in 1 town belong to no region yet (town without location or district). They are sorted in by themselves once the place is identified.');

        // One found is found again: said under it, the box keeps the focus.
        await expect(win(page).locator('.house-regions-again')).toHaveCount(0);
        await box(page, 'cz-bohemia').check();
        await expect(win(page).locator('.house-regions-again')).toHaveText('Found again: the current list stays valid; the task completes and corrects it.');
        await expect(box(page, 'cz-bohemia')).toBeFocused();
        await box(page, 'cz-bohemia').uncheck();
        await box(page, 'pl-galicia').uncheck();
        await expect(page.locator('#house-regions-sum')).toHaveText('1 task · about 20 min of agent work · uses the AI subscription');

        fake.replies.push(ok({ queued: ['cz-moravia'], regions: regions('r2', [BOHEMIA, { ...MORAVIA, state: 'queued' }, GALICIA]) }));
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        expect(fake.posts).toEqual([{ regions: ['cz-moravia'] }]);
        await expect(page.locator('.toast').filter({ hasText: 'Sources for houses: 1 region queued in the research.' })).toBeVisible();
        // The row says so at once, before the research's next status; the focus is back at its button.
        await expect(status(page)).toHaveText('Bohemia found 3 Jan · Moravia queued · Galicia default for now');
        await expect(opener(page)).toBeFocused();
        expect(await page.evaluate(() => (window.Strom.UI as unknown as { __links: string[] }).__links)).toEqual([]);
        await poll(page);
        await expect(status(page)).toHaveText('Bohemia found 3 Jan · Moravia queued · Galicia default for now');
    });

    test('a region queued or kept up cannot be asked for; nothing chosen, nothing to send; Esc sends nothing', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA, SAXONY, UPDATED])));
        await expect(status(page)).toHaveText('4 regions: 2 found, 1 in line, 1 default for now');
        await opener(page).click();
        await expect(box(page, 'de-saxony')).toBeDisabled();
        await expect(box(page, 'de-saxony')).toHaveAccessibleDescription('3 houses in 1 town · queued · cannot be asked twice');
        await expect(box(page, 'cz-silesia')).toBeDisabled();
        await expect(page.locator('#house-regions-queue')).toHaveText('The task goes to the top of the research queue and waits for its next run; nothing starts right away. Houses of this region wait until the task is finished.');
        await expect(page.locator('#house-regions-off')).toBeHidden();
        await box(page, 'cz-moravia').uncheck();
        await expect(page.locator('#house-regions-sum')).toHaveText('Nothing chosen.');
        await expect(go(page)).toBeDisabled();
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
        await expect(opener(page)).toBeFocused();
        expect(fake.posts).toEqual([]);
    });

    test('which houses wait follows the choice: no sources found, all found, both; de fits, on a phone too', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await setup(page, houses(true, regions('r1', [BOHEMIA, { ...MORAVIA, name: 'Mähren und Schlesisches Grenzland' }, GALICIA])));
        await page.evaluate(() => { window.Strom.UI.closeResearchTreeSettings?.(); window.Strom.UI.setLanguage('de'); });
        await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
        await opener(page).click();
        const queue = page.locator('#house-regions-queue');
        const fits = async (name: string): Promise<void> => {
            for (const [width, height] of [[1440, 900], [1024, 768], [390, 844]] as const) {
                await page.setViewportSize({ width, height });
                expect(await win(page).evaluate(el => [el, ...el.querySelectorAll<HTMLElement>('*')]
                    .filter(e => e.clientWidth && getComputedStyle(e).display !== 'inline' && e.scrollWidth > e.clientWidth + 1).map(e => e.id || e.className)), `${name} ${width}`).toEqual([]);
                for (const colorScheme of process.env.STROM_SHOTS ? ['dark', 'light'] as const : []) {
                    await page.emulateMedia({ colorScheme });
                    await win(page).screenshot({ path: `${process.env.STROM_SHOTS}/${name}-${width}-${colorScheme}.png` });
                }
            }
        };
        await expect(queue).toContainText('Die Häuser dieser Gebiete warten, bis die Aufträge fertig sind.');
        await fits('ceka');
        await box(page, 'cz-bohemia').check();
        await expect(queue).toContainText('Häuser in Gebieten mit ermittelten Quellen werden derweil weiter erforscht; Häuser der übrigen gewählten Gebiete warten');
        await fits('smiseny');
        await box(page, 'cz-moravia').uncheck();
        await box(page, 'pl-galicia').uncheck();
        await expect(queue).toContainText('Die Häuser werden derweil mit den bisherigen Quellen weiter erforscht.');
        await fits('zjisteno');
    });

    test('refused: the choice stays with the reason; a region gone from the tree leaves the list', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA, GALICIA])));
        await opener(page).click();
        const err = page.locator('#house-regions-err');
        fake.replies.push({ status: 423, body: { error: 'x', code: 'locked', reasonCode: 'tree.newer.beta' } });
        await go(page).click();
        await expect(err).toHaveText('Nothing was written: the research was last written by a newer version of Strom Research. Adding works after updating Strom Research. The choice stays.');
        await expect(box(page, 'cz-moravia')).toBeChecked();
        fake.replies.push({ status: 503, body: { error: 'Busy.', code: 'research.busy' } });
        await expect(go(page)).toBeEnabled();
        await go(page).click();
        await expect(err).toContainText('busy');
        await expect(err).toContainText('The choice stays.');

        fake.replies.push({ status: 400, body: { error: 'x', code: 'house.body', reasonCode: 'region.unknown', regions: ['pl-galicia'] } });
        await go(page).click();
        await expect(page.locator('#house-regions-meanwhile')).toHaveText('No longer in the tree: Galicia. The rest of the choice stays.');
        await expect(err).toBeHidden();
        await expect(box(page, 'pl-galicia')).toHaveCount(0);
        await expect(box(page, 'cz-moravia')).toBeChecked();
        // Nothing was written, so the rest goes again on the person's word.
        fake.replies.push(ok({ alive: ['cz-moravia'], regions: regions('r2', [BOHEMIA, { ...MORAVIA, state: 'queued' }]) }));
        await go(page).click();
        await expect(page.locator('.toast').filter({ hasText: 'All regions chosen are already queued.' })).toBeVisible();
        expect(fake.posts.at(-1)).toEqual({ regions: ['cz-moravia'] });
    });

    test('queued meanwhile: out of the choice; the research gone: the button rests, the choice stays', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA, GALICIA])));
        await opener(page).click();
        fake.bridge.statusExtra!.houses = houses(true, regions('r2', [BOHEMIA, { ...MORAVIA, state: 'queued' }, GALICIA]));
        await poll(page);
        await expect(page.locator('#house-regions-meanwhile')).toHaveText('Queued meanwhile: Moravia. Dropped from the choice; the rest of the choice stays.');
        await expect(box(page, 'cz-moravia')).toBeDisabled();
        await expect(box(page, 'pl-galicia')).toBeChecked();
        // In a low window the reason is under the list: it comes into view, whole.
        await page.setViewportSize({ width: 390, height: 640 });
        fake.bridge.down = true;
        await poll(page);
        await expect(page.locator('#house-regions-err')).toHaveText('The research stopped responding. The choice stays; adding works once it runs again.');
        await expect(page.locator('#house-regions-err')).toBeInViewport({ ratio: 1 });
        await expect(go(page)).toBeDisabled();
        await page.locator('#house-regions-cancel').click();
        await expect(opener(page)).toBeDisabled();
        await expect(status(page)).toHaveText('Bohemia found 3 Jan · Moravia queued · Galicia default for now');
        expect(fake.posts).toEqual([]);
    });

    test('no row in an older research nor in a tree without a house in a town; only unplaced houses: said, nothing to choose', async ({ page }) => {
        const said = houses(true, regions('r1', [BOHEMIA]));
        const fake = await setup(page, said, FEATURES.filter(f => f !== 'house.regions'));
        await expect(page.locator('#research-houses-on')).toHaveCount(1);
        await expect(row(page)).toHaveCount(0);
        fake.bridge.features = FEATURES;
        fake.bridge.statusExtra!.houses = houses(true, regions('r2', []));
        await poll(page);
        await expect(row(page)).toHaveCount(0);
        fake.bridge.statusExtra!.houses = houses(true, regions('r3', [], { houses: 2, towns: 1 }));
        await poll(page);
        await expect(status(page)).toContainText('No house belongs to a region yet');
        await expect(opener(page)).toBeDisabled();
    });

    test('an archive: no row', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA])));
        await opener(page).click();
        fake.replies.push({ status: 409, body: { error: 'x', code: 'house.archive' } });
        await go(page).click();
        await expect(win(page)).toHaveCount(0);
        await expect(row(page)).toHaveCount(0);
        await expect(page.locator('.toast').filter({ hasText: 'Nothing was queued: the research takes no tasks.' })).toBeVisible();
    });

    test('the tree an archive by its status, the window open: it closes and says that nothing was queued', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA])));
        await opener(page).click();
        fake.bridge.features = FEATURES.filter(f => f !== 'house.auto');
        await poll(page);
        await expect(win(page)).toHaveCount(0);
        await expect(page.locator('.toast').filter({ hasText: 'Nothing was queued: the research takes no tasks.' })).toBeVisible();
        expect(fake.posts).toEqual([]);
    });

    test('the research gone under the open window: the button of the row rests at once', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA])));
        await opener(page).click();
        fake.bridge.down = true;
        await poll(page);
        await expect(page.locator('#house-regions-err')).toContainText('The research stopped responding.');
        // No waiting: read in the same step as the close.
        expect(await page.evaluate(() => {
            document.getElementById('house-regions-cancel')!.click();
            return {
                off: (document.getElementById('research-houses-regions-open') as HTMLButtonElement).disabled,
                focus: document.activeElement?.id,
            };
        })).toEqual({ off: true, focus: 'research-tree-settings-x' });
    });

    test('a failed write and a full disk: the app\'s own words, no path of the research, nothing of unsent edits', async ({ page }) => {
        const fake = await setup(page, houses(true, regions('r1', [BOHEMIA, MORAVIA])));
        await opener(page).click();
        const err = page.locator('#house-regions-err');
        const path = 'no permission to use: /invented/research/tasks.jsonl';
        fake.replies.push({ status: 500, body: { error: path, code: 'house.failed' } });
        await go(page).click();
        await expect(err).toHaveText('The research could not record it. The choice stays.');
        for (const code of ['disk.full', 'x']) {
            await box(page, 'cz-moravia').uncheck();
            await box(page, 'cz-moravia').check();
            await expect(err).toBeHidden();
            fake.replies.push({ status: 507, body: { error: path, code } });
            await go(page).click();
            await expect(err).toHaveText('Nothing was written: the disk of the research is full. The choice stays.');
        }
        await expect(box(page, 'cz-moravia')).toBeChecked();
    });

    test('house history off: the row does not say that the research finds the sources by itself', async ({ page }) => {
        const fake = await setup(page, houses(false, regions('r1', [BOHEMIA, MORAVIA])));
        const desc = row(page).locator('.settings-desc');
        await expect(desc).toContainText('With House history off it does not find the sources itself');
        await expect(desc).not.toContainText('nothing needs setting');
        fake.bridge.statusExtra!.houses = { ...houses(true, regions('r1', [BOHEMIA, MORAVIA])), rev: 'h2' };
        await poll(page);
        await expect(desc).toContainText('It finds them itself, once per region');
    });

    test('a long list: the tasks, the time and that nothing starts stand above the buttons, the list scrolls', async ({ page }) => {
        const many = Array.from({ length: 13 }, (_, i): Region => ({ ...MORAVIA, key: `xx-r${i}`, name: `Invented region number ${i + 1}` }));
        await setup(page, houses(true, { ...regions('r1', many, { houses: 2, towns: 1 }), estimate: { minutes: 20, usd: 0.5, measured: true } }));
        await opener(page).click();
        for (const [width, height] of [[1440, 900], [1024, 768], [390, 844], [390, 640], [844, 390]] as const) {
            await page.setViewportSize({ width, height });
            const at = `${width}×${height}`;
            for (const id of ['sum', 'queue', 'go', 'cancel']) await expect(page.locator(`#house-regions-${id}`), `${at} ${id}`).toBeInViewport({ ratio: 1 });
            await expect(page.locator('#house-regions-sum')).toContainText('13 tasks');
            const m = await win(page).evaluate(el => {
                const body = el.querySelector('.modal-content')!;
                const modal = el.querySelector('.modal')!;
                return { seen: body.clientHeight, scrolls: body.scrollHeight > body.clientHeight, over: modal.scrollWidth - modal.clientWidth, top: body.scrollTop };
            });
            expect(m, at).toMatchObject({ scrolls: true, over: 0, top: 0 });
            // At least one whole region beside the texts.
            expect(m.seen, at).toBeGreaterThanOrEqual(100);
            await box(page, 'xx-r12').scrollIntoViewIfNeeded();
            await expect(box(page, 'xx-r12'), at).toBeInViewport({ ratio: 1 });
            await win(page).locator('.modal-content').evaluate(el => { el.scrollTop = 0; });
        }
        // Too low for both: the list stays, the dialog scrolls down to its buttons.
        await page.setViewportSize({ width: 390, height: 400 });
        expect(await win(page).locator('.modal-content').evaluate(el => el.clientHeight)).toBeGreaterThanOrEqual(100);
        await go(page).scrollIntoViewIfNeeded();
        await expect(go(page)).toBeInViewport({ ratio: 1 });
    });
});
