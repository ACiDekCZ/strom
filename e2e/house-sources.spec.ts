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

/** A change made in the fake's list, as the research makes it. */
function apply(f: Fake, c: Record<string, unknown>): { status: number; body: unknown } {
    if (c.op !== 'add' && c.rev !== listOf(f).rev) return { status: 409, body: { code: 'source.changed', rev: listOf(f).rev } };
    const at = f.sources.findIndex(s => s.id === c.id);
    let row: Src | undefined;
    if (c.op === 'add') {
        row = { id: `n${f.rev}`, kind: c.kind, text: c.text as string, ...(c.url ? { url: c.url } : {}), ...(c.years ? { years: c.years } : {}), who: c.who, origin: 'person', addedAt: '2026-11-20', can: OWN };
        f.sources = [...f.sources, row];
    } else if (at < 0) return { status: 404, body: { code: 'source.gone' } };
    else if (c.op === 'delete') f.sources = f.sources.filter(s => s.id !== c.id);
    else {
        const was = f.sources[at]!;
        const { region: _r, op: _o, id: _i, rev: _v, why, ...set } = c;
        row = c.op === 'drop' ? { ...was, dropped: { at: '2026-11-20', by: 'person', ...(why ? { why } : {}) } }
            : c.op === 'restore' ? { ...was, dropped: undefined }
                : c.op === 'supplied-url' ? { ...was, url: was.suppliedUrl, suppliedUrl: undefined }
                    : { ...was, ...set, ...(set.url ? { invalid: undefined } : {}) };
        f.sources = f.sources.map(s => (s.id === c.id ? row! : s));
    }
    f.rev++;
    const list = listOf(f);
    return { status: 200, body: { rev: list.rev, ...(row ? { row } : {}), list, head: 'a'.repeat(40), parent: 'b'.repeat(40) } };
}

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
            const change = JSON.parse(route.request().postData() ?? 'null') as Record<string, unknown>;
            fake.posts.push(change);
            if (bad) { await json(bad.status, bad.body); return; }
            const said = apply(fake, change);
            await json(said.status, said.body);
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

const act = (page: Page, name: string) => win(page).locator('.hrs-detail').getByRole('button', { name, exact: true });
const form = (page: Page) => page.locator('#house-source-form-modal');
const said = (page: Page) => page.locator('#house-sources-said');
const bohemia = async (page: Page, fake: Fake) => { void fake; await opener(page).click(); await link(page, 'cz-bohemia').click(); await expect(row(page, 's1')).toBeVisible(); };

test.describe('The sources of a region changed by a person', () => {
    test('excluded with a reason, restored, an own one added: the focus and the words follow', { tag: '@smoke' }, async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        await row(page, 's1').click();
        await act(page, 'Exclude…').click();
        const why = win(page).getByLabel('Why (optional)');
        await expect(why).toBeFocused();
        // Esc gives it up, its button has the focus.
        await why.press('Escape');
        await expect(act(page, 'Exclude…')).toBeFocused();
        await act(page, 'Exclude…').press('Enter');
        await why.fill('covers other places');
        await why.press('Enter');
        await expect(said(page)).toHaveText('Source excluded.');
        await expect(row(page, 's1')).toContainText('excluded by a person on 20 Nov · “covers other places”');
        await expect(group(page, 'Topographies').locator('h3')).toBeFocused();
        await expect(group(page, 'Topographies').locator('.hrs-none')).toContainText('the only source is excluded (below)');

        await row(page, 's1').click();
        await act(page, 'Restore').click();
        await expect(said(page)).toHaveText('Source restored. Finished houses do not reopen by themselves; Research again takes it for each house among the sources not gone through.');
        await expect(row(page, 's1')).toBeFocused();

        await group(page, 'Aerial photos').getByRole('button', { name: 'Add a source…' }).click();
        await expect(form(page).locator('h2')).toHaveText('Add a source · Bohemia');
        await expect(form(page).locator('#hsf-kind')).toHaveValue('aerial');
        await expect(form(page).locator('#hsf-text')).toBeFocused();
        await form(page).locator('#hsf-text').fill('Aerial photos of the model district');
        await expect(form(page).locator('#hsf-count')).toHaveText('35 / 1000');
        await form(page).locator('#hsf-url').fill('www.example.org/aerial');
        await expect(form(page).getByRole('radio', { name: /The research/ })).toBeChecked();
        await form(page).getByRole('button', { name: 'Save source' }).click();
        await expect(form(page).locator('#hsf-e-url')).toHaveText('The address must start with http:// or https://.');
        await expect(form(page).locator('#hsf-url')).toBeFocused();
        await form(page).locator('#hsf-url').fill('https://example.org/aerial');
        await expect(form(page).locator('#hsf-e-url')).toBeHidden();
        await form(page).getByRole('button', { name: 'Save source' }).click();
        await expect(form(page)).toHaveCount(0);
        await expect(said(page)).toContainText('Source added to Aerial photos. Finished houses do not reopen by themselves');
        const added = group(page, 'Aerial photos').locator('.hrs-row');
        await expect(added).toBeFocused();
        await expect(added).toHaveAttribute('aria-expanded', 'false');
        await page.keyboard.press('Escape');
        await expect(link(page, 'cz-bohemia')).toBeFocused();
        expect(fake.posts).toEqual([
            { region: 'cz-bohemia', op: 'drop', id: 's1', why: 'covers other places', rev: '0000000000000001' },
            { region: 'cz-bohemia', op: 'restore', id: 's1', rev: '0000000000000002' },
            { region: 'cz-bohemia', op: 'add', kind: 'aerial', text: 'Aerial photos of the model district', url: 'https://example.org/aerial', who: 'research', rev: '0000000000000003' },
        ]);
    });

    test('nothing written: every field that is needed says so; without an address a person goes through it', async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        await page.locator('#house-sources-add').click();
        const f = form(page);
        await expect(f.locator('#hsf-kind')).toBeFocused();
        await expect(f.locator('#hsf-kind option')).toHaveCount(9);
        await f.locator('#hsf-go').click();
        await expect(f.locator('.ferr:visible')).toHaveText(['The kind is missing: one of the list is needed.', 'The text is missing: what the source holds.']);
        await expect(f.locator('#hsf-kind')).toBeFocused();
        await f.locator('#hsf-kind').selectOption('land-registers');
        await f.locator('#hsf-text').fill('x'.repeat(1003));
        await f.getByRole('radio', { name: /The research/ }).check();
        await f.locator('#hsf-go').click();
        await expect(f.locator('.ferr:visible')).toHaveText(['The text is 3 characters longer than fits (1000 at most).', 'A source the research goes through needs an address.']);
        await f.getByRole('radio', { name: /A person by hand/ }).check();
        await f.locator('#hsf-text').fill('Ledger of the model estate');
        await f.locator('#hsf-go').click();
        await expect(said(page)).toHaveText('Source added to Land registers. A person goes through it by hand, not the agent; what is found in it can be attached at the house with Attach material.');
        expect(fake.posts).toHaveLength(1);
    });

    test('an own source changed: only what changed goes; a supplied one its address and years, back to the supplied address', async ({ page }) => {
        const fake = await setup(page);
        fake.sources = [{ ...TOPO, suppliedUrl: 'https://example.org/first' }, LAND, { ...NAMES, invalid: { since: '2026-11-01', why: 'it stopped answering' } }];
        await bohemia(page, fake);
        await row(page, 's2').click();
        await act(page, 'Edit…').click();
        await form(page).locator('#hsf-years').fill('1652–1800');
        await form(page).locator('#hsf-go').click();
        await expect(said(page)).toHaveText('Source saved.');
        await expect(row(page, 's2')).toBeFocused();
        await expect(row(page, 's2')).toContainText('1652–1800');

        await row(page, 's1').click();
        await expect(act(page, 'Edit…')).toHaveCount(0);
        await act(page, 'Correct address and years…').click();
        await expect(form(page).locator('select, textarea, [type="radio"]')).toHaveCount(0);
        await expect(form(page)).toContainText('The text of a supplied or found source cannot be changed');
        await form(page).getByRole('button', { name: 'Use the supplied address' }).click();
        await expect(form(page).locator('#hsf-url')).toHaveValue('https://example.org/first');
        await form(page).locator('#hsf-go').click();
        await expect(form(page)).toHaveCount(0);

        await row(page, 's3').click();
        await expect(win(page).locator('.hrs-detail')).toContainText('With a new address it applies again.');
        await act(page, 'Correct address and years…').click();
        await expect(form(page)).toContainText('Invalid since 1 Nov: it stopped answering. With a new address it applies again.');
        await form(page).locator('#hsf-url').fill('https://example.org/names');
        await form(page).locator('#hsf-go').click();
        await expect(group(page, 'Local names').locator('[data-source="s3"]')).toBeFocused();
        expect(fake.posts.map(({ region: _r, rev: _v, ...p }) => p)).toEqual([
            { op: 'edit', id: 's2', years: '1652–1800' }, { op: 'supplied-url', id: 's1' }, { op: 'fix', id: 's3', url: 'https://example.org/names' },
        ]);
    });

    test('an own source deleted only after the question; a supplied one cannot be', async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        await row(page, 's1').click();
        await expect(act(page, 'Delete…')).toHaveCount(0);
        await row(page, 's2').click();
        await act(page, 'Delete…').click();
        const ask = page.locator('#confirmation-modal');
        await expect(ask).toContainText('Land register of the Model reeveship disappears from the list of Bohemia.');
        await ask.getByRole('button', { name: 'Cancel' }).click();
        await expect(act(page, 'Delete…')).toBeFocused();
        expect(fake.posts).toEqual([]);
        await act(page, 'Delete…').click();
        await ask.getByRole('button', { name: 'Delete', exact: true }).click();
        await expect(said(page)).toHaveText('Source deleted.');
        await expect(row(page, 's2')).toHaveCount(0);
        await expect(group(page, 'Land registers').locator('h3')).toBeFocused();
    });

    test('the list changed meanwhile: made once more over the new one; changed again, said in the row', async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        fake.rev = 7;
        await row(page, 's3').click();
        await act(page, 'Exclude…').click();
        await act(page, 'Exclude').click();
        await expect(said(page)).toHaveText('Source excluded.');
        expect(fake.posts.map(p => p.rev)).toEqual(['0000000000000001', '0000000000000007']);

        const changed = { status: 409, body: { code: 'source.changed' } };
        await row(page, 's1').click();
        await act(page, 'Exclude…').click();
        await win(page).getByLabel('Why (optional)').fill('kept');
        // The reads between the writes answer; both writes are refused.
        await page.route(u => u.pathname.endsWith('/houses/sources'), async route => {
            if (route.request().method() !== 'POST') { await route.fallback(); return; }
            await route.fulfill({ status: changed.status, contentType: 'application/json', body: JSON.stringify(changed.body) });
        });
        await act(page, 'Exclude').click();
        await expect(win(page).locator('.hrs-detail [role="alert"]')).toHaveText('The source has changed meanwhile. The list is loaded again.');
        await expect(win(page).getByLabel('Why (optional)')).toHaveValue('kept');
    });

    test('refused: what is written stays with the reason; gone, it becomes a new source; the same one is shown or restored', async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        await row(page, 's2').click();
        await act(page, 'Edit…').click();
        const f = form(page);
        await f.locator('#hsf-text').fill('Land register, corrected');
        const err = f.locator('#hsf-err');
        for (const [status, body, text] of [
            [423, { code: 'locked' }, 'Another session holds the research and it takes no write now. The source being written stays; it can be saved once that session ends.'],
            [503, { code: 'research.busy' }, 'The research is busy right now; not recorded. It works again in a moment. The source being written stays; it can be tried again in a moment.'],
            [500, { code: 'house.failed', error: 'EACCES /some/path' }, 'The source being written stays; it can be tried again in a moment.'],
        ] as const) {
            fake.fail.push({ status, body });
            await f.locator('#hsf-go').click();
            await expect(err).toContainText(text);
            await expect(err).not.toContainText('/some/path');
            await expect(f.locator('#hsf-text')).toHaveValue('Land register, corrected');
            await expect(f.locator('#hsf-go')).toBeEnabled();
        }

        fake.sources = fake.sources.filter(s => s.id !== 's2');
        await f.locator('#hsf-go').click();
        await expect(err).toHaveText('The source has meanwhile gone from the list. The edit stays; it can be saved as a new source.');
        await expect(f.locator('h2')).toHaveText('Add a source · Bohemia');
        await expect(f.locator('#hsf-text')).toHaveValue('Land register, corrected');
        await expect(f.locator('#hsf-kind')).toHaveValue('land-registers');

        fake.fail.push({ status: 409, body: { code: 'source.duplicate', id: 's4', dropped: true } });
        await f.locator('#hsf-go').click();
        await expect(f.locator('#hsf-e-text')).toContainText('The same source is among the excluded: Postcards of other towns (excluded 3 Nov)');
        await f.getByRole('button', { name: 'Restore it' }).click();
        await expect(f).toHaveCount(0);
        await expect(row(page, 's4')).toBeFocused();
        await expect(said(page)).toContainText('Source restored.');

        await page.locator('#house-sources-add').click();
        await f.locator('#hsf-kind').selectOption('field-names');
        await f.locator('#hsf-text').fill('Field names by municipality');
        fake.fail.push({ status: 409, body: { code: 'source.duplicate', id: 's3', dropped: false } });
        await f.locator('#hsf-go').click();
        await f.getByRole('button', { name: 'Show it' }).click();
        await expect(row(page, 's3')).toBeFocused();
        await expect(row(page, 's3')).toHaveAttribute('aria-expanded', 'true');
    });

    test('the research gone: the actions rest with why, the reason and the source being written stay', async ({ page }) => {
        const fake = await setup(page);
        await bohemia(page, fake);
        await row(page, 's1').click();
        await act(page, 'Exclude…').click();
        const why = win(page).getByLabel('Why (optional)');
        await why.fill('half a rea');
        fake.bridge.down = true;
        await poll(page);
        await expect(page.locator('#house-sources-down')).toBeVisible();
        await expect(why).toHaveValue('half a rea');
        await expect(why).toBeFocused();
        await expect(act(page, 'Exclude')).toBeDisabled();
        await expect(page.locator('#house-sources-add')).toBeDisabled();
        await expect(page.locator('#house-sources-add')).toHaveAttribute('title', 'Editing works once the research runs.');
        fake.bridge.down = false;
        await poll(page);
        await expect(act(page, 'Exclude')).toBeEnabled();
        await expect(why).toHaveValue('half a rea');

        await page.locator('#house-sources-add').click();
        await form(page).locator('#hsf-kind').selectOption('address');
        await form(page).locator('#hsf-text').fill('Address points');
        fake.bridge.down = true;
        await form(page).locator('#hsf-go').click();
        await expect(form(page).locator('#hsf-err')).toContainText('The source being written stays; it can be saved once the research runs.');
        await expect(form(page).locator('#hsf-text')).toHaveValue('Address points');
    });
});

/** One source of every way the research goes through it, and each reason of a person's one (spec 211 §3, §4). */
const WAYS: Src[] = [
    { ...TOPO, route: 'direct' }, { ...LAND, id: 'w2', route: 'slow' }, { ...NAMES, id: 'w3', route: 'browser' }, { ...NAMES, id: 'w4', text: 'Signed maps', route: 'signed' },
    ...['terms', 'setting', 'source', 'place', 'login', 'paid', 'human-check', 'panorama', 'refused', 'browser'].map(why => ({ ...NAMES, id: `h-${why}`, text: `By ${why}`, route: 'manual', why })),
    { ...NAMES, id: 'w5', text: 'Paused', route: 'manual', sign: 'paused' }, { ...NAMES, id: 'w6', text: 'Lapsed', route: 'manual', sign: 'lapsed' }, { ...OUT, route: 'direct' },
];

test.describe('The sources by how they are gone through (spec 211)', () => {
    const chips = (page: Page) => win(page).locator('.state-filter [data-state-filter]');
    const chip = (page: Page, state: string) => win(page).locator(`.state-filter [data-state-filter="${state}"]`);
    const rows = (page: Page) => win(page).locator('[data-source]');
    const start = async (page: Page, sources: Src[] = WAYS): Promise<Fake> => {
        const fake = await setup(page);
        fake.sources = structuredClone(sources);
        await opener(page).click();
        await link(page, 'cz-bohemia').click();
        await expect(rows(page).first()).toBeVisible();
        return fake;
    };

    test('narrowed by a state: only what is there, the rest of the kinds away; the unfolded source stays; Clear filter', async ({ page }) => {
        const fake = await start(page);
        await expect(chips(page)).toHaveText(['All 17', 'Agent goes through 2', 'Through the browser 1', /^Signed \d/, /^By hand \d+/, 'Excluded 1']);
        const n = await chips(page).locator('.hd-chip-n').allTextContents();
        expect(n.slice(1).reduce((a, x) => a + Number(x), 0)).toBe(17);
        await expect(row(page, 'h-login')).toContainText('by hand: the website requires signing in');
        await chip(page, 'browser').click();
        await expect(rows(page)).toHaveCount(1);
        await expect(chip(page, 'browser')).toBeFocused();
        await expect(win(page).locator('.hrs-group')).toHaveCount(1);
        await row(page, 'w3').click();
        await expect(win(page).locator('.hrs-facts')).toContainText('the agent goes through it in the browser');
        // Its website signed meanwhile: the list read again, the one unfolded stays until it is folded.
        fake.sources = fake.sources.map(s => (s.id === 'w3' ? { ...s, route: 'signed' } : s));
        fake.rev++;
        await news(page, fake, 'r2');
        await expect(win(page).locator('.hrs-facts')).toContainText('signed');
        await expect(row(page, 'w3')).toBeVisible();
        await row(page, 'w3').click();
        await expect(rows(page)).toHaveCount(0);
        await win(page).locator('button.link-button[data-state-filter=""]').click();
        await expect(rows(page)).toHaveCount(17);
    });

    test('awaiting a decision and not allowed only when there are such', async ({ page }) => {
        const fake = await start(page);
        await expect(chip(page, 'ask')).toHaveCount(0);
        await expect(chip(page, 'none')).toHaveCount(0);
        fake.sources = [...fake.sources, { ...NAMES, id: 'q1', route: 'ask' }, { ...NAMES, id: 'q2', route: 'none', why: 'terms' }];
        fake.rev++;
        await news(page, fake, 'r2');
        await expect(chip(page, 'ask')).toContainText('1');
        await expect(chip(page, 'none')).toContainText('1');
    });

    test('an older research: no filter, who goes through it as before', async ({ page }) => {
        await start(page, [TOPO, LAND, NAMES, OUT]);
        await expect(chips(page)).toHaveCount(0);
        await expect(rows(page)).toHaveCount(4);
        await expect(row(page, 's2')).toContainText('a person');
    });

    for (const lang of ['cs', 'en', 'de', 'pl'] as const) {
        test(`the filter and every reason fit in ${lang}`, async ({ page }) => {
            const long = 'Grundbuch-der-Herrschaft-Hinterwaldhausen';
            const fake = await setup(page);
            fake.sources = structuredClone([...WAYS, { ...NAMES, id: 'q1', text: long, route: 'ask' }, { ...NAMES, id: 'q2', route: 'none', why: 'terms' }]);
            await page.evaluate(l => window.Strom.UI.setLanguage(l), lang);
            await opener(page).click();
            await link(page, 'cz-bohemia').click();
            await row(page, 'h-human-check').click();
            for (const [w, h] of [[1440, 900], [1024, 768], [390, 844]] as const) {
                await page.setViewportSize({ width: w, height: h });
                await expect(chips(page)).toHaveCount(8);
                const boxes = await chips(page).evaluateAll(els => els.map(e => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, over: e.scrollWidth > e.clientWidth + 1 }; }));
                const box = (await win(page).locator('.state-filter').boundingBox())!;
                for (const [i, x] of boxes.entries()) {
                    expect(x.over).toBe(false);
                    expect(x.r).toBeLessThanOrEqual(box.x + box.width + 0.5);
                    for (const y of boxes.slice(i + 1)) expect(x.r <= y.l || y.r <= x.l || x.b <= y.t || y.b <= x.t).toBe(true);
                }
                expect(await win(page).evaluate(el => [...el.querySelectorAll<HTMLElement>('.modal, .modal *')]
                    .filter(e => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).display !== 'inline' && getComputedStyle(e).textOverflow !== 'ellipsis' && !e.classList.contains('sr-only'))
                    .map(e => `${e.className} ${e.scrollWidth}>${e.clientWidth}`)), String(w)).toEqual([]);
                if (!process.env.STROM_SHOTS_DIR) continue;
                for (const theme of ['light', 'dark']) {
                    await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
                    await win(page).locator('.state-filter').scrollIntoViewIfNeeded();
                    await page.screenshot({ path: `${process.env.STROM_SHOTS_DIR}/prameny-${w}-${lang}-${theme}.png` });
                }
            }
        });
    }
});
