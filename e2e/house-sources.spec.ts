import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, openResearch, poll, BRIDGE, FakeBridge } from './research-bridge.js';

/**
 * The sources of a region (spec 210 §1–§4, §6, §7), the second level of "Sources for houses": read from the research,
 * drawn anew only when a list changed, the unfolded row and the focus kept. A fake bridge with invented data.
 */

const FEATURES = ['house', 'house.material', 'house.auto', 'house.request', 'house.regions', 'house.sources', 'seal.foreign', 'disk.full'];

type Src = Record<string, unknown> & { id: string };
const SUPPLIED = { text: false, url: true, years: true, who: false, kind: false, drop: true, delete: false };
const OWN = { text: true, url: true, years: true, who: true, kind: true, drop: true, delete: true };
const TOPO: Src = { id: 's1', kind: 'topography', lang: 'en', text: `Topography of the model estate: ${'the entry of the village, its mills and farms; '.repeat(6)}`, url: `https://example.org/topography/${'volume-of-the-model-estate/'.repeat(6)}`, years: '1833–1849', who: 'research', origin: 'supplied', openedAt: '2026-01-03', can: SUPPLIED };
const LAND: Src = { id: 's2', kind: 'land-registers', text: 'Land register of the Model reeveship', years: '1652–1790', who: 'person', origin: 'person', addedAt: '2026-11-02', can: OWN };
const NAMES: Src = { id: 's3', kind: 'field-names', text: 'Field names by municipality', lang: 'en', where: 'national name database', who: 'research', origin: 'supplied', can: SUPPLIED };
const OUT: Src = { id: 's4', kind: 'pictures', text: 'Postcards of other towns', who: 'research', origin: 'found', dropped: { at: '2026-11-03', by: 'person', why: 'too broad' }, can: SUPPLIED };

const BOHEMIA = { key: 'cz-bohemia', name: 'Bohemia', houses: 14, towns: 6, state: 'found', base: 'list', at: '2026-01-03', sources: 3 };
const MORAVIA = { key: 'cz-moravia', name: 'Moravia', houses: 5, towns: 2, state: 'none', base: 'guide', sources: 0 };
const houses = (rev: string, items: unknown[] = [BOHEMIA, MORAVIA]) => ({
    on: true, rev: 'h1', counts: { done: 0, running: 0, queued: 0, waiting: 0, held: 0 },
    regions: { rev, items, unknown: { houses: 0, towns: 0 }, estimate: { minutes: 20, measured: false } },
});

interface Fake { bridge: FakeBridge; rev: number; sources: Src[]; more: Record<string, unknown>; reads: number; fail: { status: number; body: unknown }[]; posts: Record<string, unknown>[] }

const listOf = (f: Fake, key = 'cz-bohemia') => {
    const r = key === 'cz-bohemia' ? BOHEMIA : MORAVIA;
    return {
        rev: f.rev.toString(16).padStart(16, '0'), region: { ...r, sources: undefined }, searched: key === 'cz-bohemia' ? ['topography', 'aerial'] : [],
        missing: key === 'cz-bohemia' ? [{ kind: 'aerial', where: 'the archive of aerial photos' }] : [], sources: key === 'cz-bohemia' ? f.sources : [], ...f.more,
    };
};

async function setup(page: Page, features = FEATURES): Promise<Fake> {
    await page.clock.setFixedTime(new Date('2026-11-20T10:30:00Z'));
    const bridge = await fakeBridge(page, { features, statusExtra: { houses: houses('r1') } });
    const fake: Fake = { bridge, rev: 1, sources: [TOPO, LAND, NAMES, OUT], more: {}, reads: 0, fail: [], posts: [] };
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses/sources`, async (route: Route) => {
        const json = (status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
        if (bridge.down) { await route.abort(); return; }
        const bad = fake.fail.shift();
        if (route.request().method() === 'GET') {
            fake.reads++;
            await (bad ? json(bad.status, bad.body) : json(200, listOf(fake, new URL(route.request().url()).searchParams.get('region')!)));
        } else {
            fake.posts.push(JSON.parse(route.request().postData() ?? 'null') as Record<string, unknown>);
            await json(bad?.status ?? 500, bad?.body ?? {});
        }
    });
    await openResearch(page);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
    return fake;
}

const opener = (page: Page) => page.locator('#research-houses-regions-open');
const win = (page: Page) => page.locator('#research-house-regions-modal');
const link = (page: Page, key: string) => win(page).locator(`[data-sources="${key}"]`);
const row = (page: Page, id: string) => win(page).locator(`[data-source="${id}"]`);
const group = (page: Page, title: string) => win(page).locator('.hrs-group').filter({ has: page.locator('h3', { hasText: title }) });
const news = async (page: Page, fake: Fake, rev: string) => { fake.bridge.statusExtra = { houses: houses(rev) }; await poll(page); };

test.describe('The sources of a region', () => {
    test('from the regions to the list and back by Esc, a row unfolds to its facts', { tag: '@smoke' }, async ({ page }) => {
        const fake = await setup(page);
        await expect(opener(page)).toHaveText('Regions and sources…');
        await expect(opener(page).locator('.research-ai-badge')).toHaveCount(0);
        await opener(page).click();
        await expect(page.locator('#house-regions-title')).toHaveText('Sources for houses');
        await expect(link(page, 'cz-bohemia')).toHaveText('3 sources ›');
        // The link does not touch the choice.
        await expect(win(page).locator('[data-region="cz-moravia"]')).toBeChecked();
        await link(page, 'cz-bohemia').click();

        await expect(page.locator('#house-sources-title')).toHaveText('Bohemia');
        await expect(page.locator('#house-sources-title')).toBeFocused();
        await expect(page.locator('#house-sources-sub')).toHaveText('14 houses in 6 towns · found 3 Jan');
        await expect(win(page).locator('.hrs-group h3')).toHaveText([
            'Address register', 'Topographies and gazetteers · 1', 'Cadastre and old maps', 'Land registers · 1', 'Local names · 1',
            'Aerial photos', 'Free pictures', 'House numbering', 'Excluded and invalid · 1',
        ]);
        await expect(group(page, 'Aerial photos').locator('.hrs-none')).toContainText('not found: the archive of aerial photos');
        await expect(group(page, 'Address register').locator('.hrs-none')).toHaveText('not searched yet');
        await expect(group(page, 'Free pictures').locator('.hrs-none')).toContainText('the only source is excluded (below)');
        await expect(row(page, 's4')).toContainText('excluded by a person on 3 Nov · “too broad”');
        await expect(row(page, 's1').locator('.hrs-text')).toHaveAttribute('lang', 'en');

        await row(page, 's1').press('Enter');
        await expect(row(page, 's1')).toHaveAttribute('aria-expanded', 'true');
        const web = win(page).locator('.hrs-facts a');
        await expect(web).toHaveAttribute('href', TOPO.url as string);
        await expect(web).toHaveAttribute('rel', 'noopener noreferrer');
        // Only one at a time.
        await row(page, 's2').click();
        await expect(win(page).locator('.hrs-detail')).toHaveCount(1);
        await expect(win(page).locator('.hrs-facts')).toContainText('added by a person on 2 Nov');

        await page.keyboard.press('Escape');
        await expect(win(page).locator('.hrs-detail')).toHaveCount(0);
        await expect(row(page, 's2')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(link(page, 'cz-bohemia')).toBeFocused();
        await expect(win(page).locator('[data-region="cz-moravia"]')).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(win(page)).toHaveCount(0);
        expect(fake.reads).toBe(1);
        expect(fake.posts).toEqual([]);
    });

    test('the list being put together: read again only when a list changed, the unfolded row and the focus stay', async ({ page }) => {
        const fake = await setup(page);
        fake.more = { building: true };
        await opener(page).click();
        await link(page, 'cz-bohemia').click();
        await expect(page.locator('#house-sources-building')).toContainText('The research is putting the list together');
        await row(page, 's3').click();
        await poll(page);
        expect(fake.reads).toBe(1);

        const y = async () => (await row(page, 's3').boundingBox())!.y;
        const before = await y();
        fake.sources = [{ ...TOPO, id: 's9', kind: 'address', text: 'Address points of the model country' }, ...fake.sources];
        fake.rev = 2;
        await news(page, fake, 'r2');
        await expect(row(page, 's9')).toHaveCount(1);
        expect(fake.reads).toBe(2);
        await expect(row(page, 's3')).toHaveAttribute('aria-expanded', 'true');
        await expect(row(page, 's3')).toBeFocused();
        if (await win(page).locator('.modal-content').evaluate(el => el.scrollTop > 0)) expect(Math.abs(await y() - before)).toBeLessThan(2);
    });

    test('no source at all: how they are found; a list that cannot be read is tried again', async ({ page }) => {
        const fake = await setup(page);
        fake.fail.push({ status: 503, body: { code: 'research.busy' } });
        await opener(page).click();
        await link(page, 'cz-moravia').click();
        await expect(page.locator('#house-sources-failed')).toContainText('The list of sources could not be loaded.');
        await page.locator('#house-sources-failed button').click();
        await expect(win(page).locator('.hrs-empty')).toHaveText([/The program supplies no sources for Moravia/, /Regions → tick the region → Add to queue/]);
        await page.locator('#house-sources-done').click();
        await expect(link(page, 'cz-moravia')).toBeFocused();
    });

    test('the research gone: the list last read stays and says so; back, it is read again', async ({ page }) => {
        const fake = await setup(page);
        await opener(page).click();
        await link(page, 'cz-bohemia').click();
        await expect(row(page, 's1')).toBeVisible();
        fake.bridge.down = true;
        await poll(page);
        await expect(page.locator('#house-sources-down')).toContainText('The research stopped responding. The list is as last loaded');
        await row(page, 's1').click();
        await expect(win(page).locator('.hrs-detail')).toHaveCount(1);
        fake.bridge.down = false;
        await news(page, fake, 'r3');
        await expect(page.locator('#house-sources-down')).toBeHidden();
        await expect(win(page).locator('.hrs-detail')).toHaveCount(1);
        expect(fake.reads).toBe(2);
    });

    test('the region gone from the tree: back on the regions, which say so', async ({ page }) => {
        const fake = await setup(page);
        fake.fail.push({ status: 404, body: { code: 'region.unknown' } });
        await opener(page).click();
        await link(page, 'cz-moravia').click();
        await expect(page.locator('#house-regions-err')).toHaveText('The region Moravia is no longer in the tree: no house belongs to it.');
        await expect(page.locator('#house-regions-title')).toBeFocused();
    });

    test('an older research: the row and the window as before, no way to the sources', async ({ page }) => {
        const fake = await setup(page, FEATURES.filter(f => f !== 'house.sources'));
        await expect(opener(page)).toContainText('Find sources…');
        await expect(opener(page).locator('.research-ai-badge')).toHaveCount(1);
        await opener(page).click();
        await expect(page.locator('#house-regions-title')).toHaveText('Find sources for houses');
        await expect(win(page).locator('.hrs-open, .hrs-li')).toHaveCount(0);
        expect(fake.reads).toBe(0);
    });
});
