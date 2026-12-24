import { test, expect, Page } from '@playwright/test';
import { fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE, type FakeBridge, type FakeMaterial } from './research-bridge.js';

/**
 * Details and frames of a sorting accepted and taken back in one write (199 §4, §5, `material.save.regions`): one,
 * all, a part; the same twice; frames changed meanwhile; one refused among good ones; Undo, also after a person's
 * change; an older research asked for exactly what it always was. A fake bridge, invented people.
 */

const NOW = new Date('2026-12-24T10:30:00Z');
const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' };
const OLDER = [...MATERIAL_FEATURES, 'material.edit', 'material.sort', 'material.decided', 'material.save', 'material.regions', 'material.houses'];
const FEATURES = [...OLDER, 'material.sort.what', 'material.save.regions'];
const BATCH = { id: 'b-12345678', name: 'Krabice od babičky', at: '2026-11-10T09:00:00Z' };
const frame = (n: number, o: Record<string, unknown> = {}) => ({
    id: `r${n}`, x: 0.1 * n, y: 0.2, w: 0.08, h: 0.1, kind: 'person', part: 'head', by: 'agent', state: 'proposal', confidence: 'high', ...o,
});
const FRAMES = [
    frame(1, { suggestPersonId: 'P0001', suggestSure: 'high' }), frame(2, { suggestPersonId: 'P0002', suggestSure: 'low' }),
    frame(3, { confidence: 'low' }), { ...frame(4, { kind: 'house', suggestHouseId: 'A0016', suggestSure: 'high' }), part: undefined },
];
const proposals = () => [
    { id: 'I0001', title: 'Harvest', kind: 'photo', date: '1931', links: [{ type: 'person', ref: 'P0001' }, { type: 'house', ref: 'A0016' }], why: 'A field', sure: 'high', regions: FRAMES, regionsBase: '' },
    { id: 'I0002', title: 'At the well', links: [{ type: 'person', ref: 'P0002' }], why: 'A well', sure: 'high' },
    { id: 'I0003', links: [], why: '', sure: 'high', regions: [frame(1), frame(2)], regionsBase: '', regionsPartial: true },
];
const PLAIN = [
    { id: 'I0001', title: 'Harvest', kind: 'photo', date: '1931', add: ['P0001'] },
    { id: 'I0002', title: 'At the well', add: ['P0002'] },
];

type Item = { id: string; regions?: Record<string, unknown>[]; regionsBase?: string; sort?: string } & Record<string, unknown>;
const items = (m: FakeMaterial, n: number) => m.saves![n].items as Item[];
const fileOf = (m: FakeMaterial, id: string) => m.files.find(f => f.id === id)!;
const win = (page: Page) => page.locator('#materials-modal');
const proposal = (page: Page) => page.locator('#material-sort-proposal');
const row = (page: Page, id: string) => proposal(page).locator(`.msp-row[data-id="${id}"]`);
const tab = (page: Page, name: string) => proposal(page).locator(`.msp-tab[data-tab="${name}"]`);

async function setup(page: Page, o: { features?: string[]; lang?: string; width?: number } = {}): Promise<{ m: FakeMaterial; bridge: FakeBridge }> {
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width: 1440, height: 900 });
    const m = fakeMaterial({ files: [1, 2, 3].map(n => materialFile(n, { batch: BATCH.id })), batches: [BATCH], people: { ...PEOPLE }, knownHouses: { A0016: 'horni lhota|16' }, sortProposals: proposals() });
    const bridge = await fakeBridge(page, { accepts: ACCEPTS, features: o.features ?? FEATURES, material: m, treeGed: researchGed() });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await poll(page);
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    const strip = win(page).locator('.mw-sort--top');
    await strip.locator('[data-sort="sort"]').click();
    await page.locator('.mdlg--sort .mdlg-sort-go').click();
    await expect(strip).toHaveAttribute('data-state', 'D');
    if (o.lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), o.lang);
    await win(page).locator('.mw-sort--top [data-sort="open"]').click();
    await expect(proposal(page)).toBeVisible();
    if (o.width) await page.setViewportSize({ width: o.width, height: o.width > 640 ? 900 : 844 });
    return { m, bridge };
}
const treeNow = (page: Page) => page.evaluate(() => JSON.stringify((window.Strom.DataManager as unknown as { getData(): unknown }).getData()));

test('all in one write, all back in one write from the toast; the tree of the app is not touched', async ({ page }) => {
    const { m } = await setup(page);
    const tree = await treeNow(page);
    expect(m.saves ?? []).toEqual([]);
    await expect(row(page, 'I0001').locator('.msp-reg-text')).toHaveText('3 heads · 1 house · 2 named · 1 uncertain');
    await expect(row(page, 'I0003').locator('.msp-reg-text')).toHaveText('2 heads · Part of the photo could not be examined');
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(m.saves).toHaveLength(1);
    const sort = [...m.sortJobs!.keys()][0];
    const [one, two, three] = items(m, 0);
    expect(one).toMatchObject({ ...PLAIN[0], addHouses: ['A0016'], regionsBase: '', sort });
    expect(one.regions!.map(r => [r.id, r.state, r.personId ?? r.houseId ?? null])).toEqual([
        ['r1', 'confirmed', 'P0001'], ['r2', 'confirmed', null], ['r3', 'proposal', null], ['r4', 'confirmed', 'A0016'],
    ]);
    expect(two).toEqual({ ...PLAIN[1], sort });
    expect(Object.keys(three).sort()).toEqual(['id', 'regions', 'regionsBase', 'sort']);
    expect(fileOf(m, 'I0001')).toMatchObject({ title: 'Harvest', persons: ['P0001'], houses: [{ id: 'A0016' }] });
    expect(await treeNow(page)).toBe(tree);

    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(tab(page, 'proposals')).toContainText('3');
    expect(m.saves).toHaveLength(2);
    expect(items(m, 1).every(i => i.sort === undefined)).toBe(true);
    expect(items(m, 1)[0]).toMatchObject({ id: 'I0001', title: '', kind: '', date: '', remove: ['P0001'], removeHouses: ['A0016'], regions: [] });
    for (const f of m.files) {
        expect([f.title, f.date, f.persons, f.houses, f.regions]).toEqual([undefined, undefined, [], undefined, undefined]);
    }
    expect(await treeNow(page)).toBe(tree);
    // The same proposal again: accepted as the first time.
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('1');
    expect(items(m, 2)[0]).toEqual(one);
});

test('a link and the frames taken off are not written; taken off for the frames alone they are turned down', async ({ page }) => {
    const { m } = await setup(page);
    await row(page, 'I0001').locator('.msp-chip.is-person .msp-chip-x').click();
    await expect(row(page, 'I0001').locator('.msp-reg-text')).toHaveText('3 heads · 1 house · 1 named · 1 uncertain');
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('1');
    expect(items(m, 0)[0].add).toBeUndefined();
    expect(items(m, 0)[0].regions![0].personId).toBeUndefined();
    expect(fileOf(m, 'I0001').persons).toEqual([]);
    await row(page, 'I0003').locator('.msp-reg-toggle').click();
    await expect(row(page, 'I0003').locator('.msp-reg-text')).toContainText('Frames removed');
    await row(page, 'I0003').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('2');
    expect(items(m, 1)[0]).toMatchObject({ id: 'I0003', regions: [], regionsBase: '' });
});

test('frames changed meanwhile: that photo is not written and says why, the others are; again: its details only', async ({ page }) => {
    const { m } = await setup(page);
    m.regionsChangeOnce = { id: 'I0001', regions: [frame(9, { state: 'confirmed', by: 'user', confidence: undefined })] };
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('2');
    await expect(row(page, 'I0001').locator('.msp-refused')).toHaveText('The frames on the photo have changed meanwhile. Nothing of this file was written; accepting again uses the current frames.');
    expect(fileOf(m, 'I0001').title).toBeUndefined();
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(items(m, 1)).toHaveLength(1);
    expect(items(m, 1)[0]).toMatchObject({ id: 'I0001', title: 'Harvest' });
    expect(items(m, 1)[0].regions).toBeUndefined();
    expect(fileOf(m, 'I0001').regions!.map(r => r.id)).toEqual(['r9']);
});

test('a house gone, the sorting gone: each says why, and one refused stops no other', async ({ page }) => {
    const { m } = await setup(page);
    m.knownHouses = {};
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('2');
    await expect(row(page, 'I0001').locator('.msp-refused')).toContainText('(merged or removed). Nothing of this file is written.');
    m.sortJobs!.clear();
    await row(page, 'I0001').locator('.msp-chip.is-house .msp-chip-x').click();
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(row(page, 'I0001').locator('.msp-refused')).toHaveText('The research no longer has this proposal. Nothing of this file was written; accepting again writes the details without the frames.');
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(items(m, 2)).toEqual([PLAIN[0]]);
});

test('Undo after a person changed the frames: nothing is undone and the row says so', async ({ page }) => {
    const { m } = await setup(page);
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('1');
    const f = fileOf(m, 'I0001');
    f.regions = [frame(7, { state: 'confirmed', by: 'user' })];
    f.regionsVersion = 'abcdefabcdef';
    await tab(page, 'done').click();
    await row(page, 'I0001').locator('.msp-undo').click();
    await expect(row(page, 'I0001').locator('.msp-refused')).toHaveText('The frames on the photo have changed since the acceptance. Nothing of this file was undone.');
    expect(f).toMatchObject({ title: 'Harvest', persons: ['P0001'] });
    await expect(tab(page, 'done')).toContainText('1');
});

test('an older research: no frames, no houses, and exactly the write of before', async ({ page }) => {
    const { m } = await setup(page, { features: OLDER });
    await expect(proposal(page).locator('.msp-reg, .msp-chip.is-house, .msp-chip-x')).toHaveCount(0);
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('2');
    expect(m.saves).toHaveLength(1);
    expect(items(m, 0)).toEqual(PLAIN);
});

for (const width of [1440, 1024, 390]) {
    test(`German at ${width}, light and dark: frames at the rows, nothing spills`, async ({ page }, info) => {
        await setup(page, { lang: 'de', width });
        await expect(row(page, 'I0001').locator('.msp-reg-text')).toHaveText('3 Köpfe · 1 Haus · 2 mit Namen · 1 unsicher');
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            expect(await proposal(page).evaluate(o => [...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && getComputedStyle(n).overflowX === 'visible' && getComputedStyle(n).display !== 'inline')
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/navrh-de-${width}-${scheme}.png` });
            else void info;
        }
    });
}
