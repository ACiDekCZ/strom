import { test, expect, Page } from '@playwright/test';
import { fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE, type FakeMaterial } from './research-bridge.js';

/**
 * Accepted proposals of the sorting written at once (1224, `material.save`):
 * one request for all of them; a file refused stays with its reason and only
 * it is sent again; Undo from the answer; a lost connection sends the very
 * same write (its `op`), a longer one leaves the rows with the reason and the
 * next acceptance finishes it; an older research as before, a file after
 * another. German at 1440/1024/390, light and dark. A fake bridge, invented people.
 */

const NOW = new Date('2026-12-24T10:30:00Z');
const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' };
const OLDER = [...MATERIAL_FEATURES, 'material.edit', 'material.sort', 'material.decided'];
const FEATURES = [...OLDER, 'material.save'];
const BATCH = { id: 'b-12345678', name: 'Krabice od babičky', at: '2026-11-10T09:00:00Z' };
const LONG = 'Die Hochzeit der Familie Pomněnková-Kapradinová in Horní Lhota an der Mühle';
const proposals = (long = false) => [
    { id: 'I0001', title: long ? LONG : 'Wedding 1924', kind: 'photo', links: [{ type: 'person', ref: 'P0001' }], why: 'A veil and a bouquet', sure: 'high' },
    { id: 'I0002', title: 'At the well', links: [{ type: 'person', ref: 'P0002' }], why: 'A well', sure: 'high' },
    { id: 'I0003', title: 'The mill', date: '1931', links: [], why: 'A mill', sure: 'high' },
];

const win = (page: Page) => page.locator('#materials-modal');
const proposal = (page: Page) => page.locator('#material-sort-proposal');
const row = (page: Page, id: string) => proposal(page).locator(`.msp-row[data-id="${id}"]`);
const tab = (page: Page, name: string) => proposal(page).locator(`.msp-tab[data-tab="${name}"]`);

async function setup(page: Page, o: { features?: string[]; long?: boolean; lang?: string; width?: number } = {}): Promise<FakeMaterial> {
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width: 1440, height: 900 });
    const material = fakeMaterial({ files: [1, 2, 3].map(n => materialFile(n, { batch: BATCH.id })), batches: [BATCH], people: { ...PEOPLE }, sortProposals: proposals(o.long) });
    await fakeBridge(page, { accepts: ACCEPTS, features: o.features ?? FEATURES, material, treeGed: researchGed() });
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
    return material;
}

test('all accepted in one write; Undo sends back what was, and takes only the people it added', async ({ page }) => {
    const material = await setup(page);
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(material.saves).toHaveLength(1);
    expect(material.saves![0]).toMatchObject({ items: [
        { id: 'I0001', title: 'Wedding 1924', kind: 'photo', add: ['P0001'] }, { id: 'I0002', title: 'At the well', add: ['P0002'] }, { id: 'I0003', title: 'The mill', date: '1931' },
    ] });
    expect([material.edits ?? [], material.assigns]).toEqual([[], []]);
    await tab(page, 'done').click();
    await row(page, 'I0001').locator('.msp-undo').click();
    await expect(tab(page, 'proposals')).toContainText('1');
    expect(material.saves![1]).toMatchObject({ items: [{ id: 'I0001', title: '', kind: '', remove: ['P0001'] }] });
    expect(material.files.find(f => f.id === 'I0001')).toMatchObject({ persons: [] });
    expect(material.files.find(f => f.id === 'I0001')!.title).toBeUndefined();
});

test('one refused: the others are written, it stays with its reason; accepted again only it is sent', async ({ page }) => {
    const material = await setup(page);
    delete (material.people as Record<string, string>).P0002;
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('2');
    await expect(row(page, 'I0002').locator('.msp-refused')).toHaveText('The research has no person Anna Svobodová (merged or removed). Nothing of this file is written.');
    await expect(page.getByText(/1 proposal was not written/).first()).toBeVisible();
    expect(material.files.find(f => f.id === 'I0002')!.title).toBeUndefined();
    material.people.P0002 = PEOPLE.P0002;
    await row(page, 'I0002').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('3');
    await expect(proposal(page).locator('.msp-refused')).toHaveCount(0);
    expect((material.saves![1].items as { id: string }[]).map(i => i.id)).toEqual(['I0002']);
    expect(material.saves![1].op).not.toBe(material.saves![0].op);
});

test('the whole write refused: nothing written, every row stays with the reason', async ({ page }) => {
    const material = await setup(page);
    material.readonly = true;
    await proposal(page).locator('.msp-accept-all').click();
    await expect(proposal(page).locator('.msp-refused')).toHaveCount(3);
    await expect(tab(page, 'done')).toContainText('0');
    expect(material.saves).toHaveLength(1);
});

test('the connection lost before the answer: the same write again by itself, and its Undo works', async ({ page }) => {
    const material = await setup(page);
    material.saveLost = 1;
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(material.saves).toHaveLength(2);
    expect(material.saves![1]).toEqual(material.saves![0]);
    await tab(page, 'done').click();
    await row(page, 'I0002').locator('.msp-undo').click();
    await expect.poll(() => material.files.find(f => f.id === 'I0002')!.persons).toEqual([]);
});

test('lost for longer: the rows say so and stay; the next acceptance finishes the same write', async ({ page }) => {
    const material = await setup(page);
    material.saveLost = 3;
    await proposal(page).locator('.msp-accept-all').click();
    await expect(proposal(page).locator('.msp-refused')).toHaveCount(3, { timeout: 15_000 });
    await expect(row(page, 'I0001').locator('.msp-refused')).toHaveText('The connection to the research was lost before its answer. Accepting again finishes it; nothing is written twice.');
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(new Set(material.saves!.map(s => s.op)).size).toBe(1);
    await tab(page, 'done').click();
    await expect(row(page, 'I0001').locator('.msp-undo')).toBeVisible();
});

test('an older research: a file after another as before', async ({ page }) => {
    const material = await setup(page, { features: OLDER });
    await proposal(page).locator('.msp-accept-all').click();
    await expect(tab(page, 'done')).toContainText('3');
    expect(material.saves ?? []).toEqual([]);
    expect(material.edits!.map(e => e.ids)).toEqual([['I0001'], ['I0002'], ['I0003']]);
    expect(material.assigns.map(a => a.files)).toEqual([['I0001'], ['I0002']]);
});

for (const width of [1440, 1024, 390]) {
    test(`German at ${width}, light and dark: the reasons at the rows, nothing spills`, async ({ page }) => {
        const material = await setup(page, { lang: 'de', long: true, width });
        delete (material.people as Record<string, string>).P0001;
        await proposal(page).locator('.msp-accept-all').click();
        await expect(row(page, 'I0001').locator('.msp-refused')).toContainText('Josef Fíšek');
        for (const scheme of ['light', 'dark'] as const) {
            await page.emulateMedia({ colorScheme: scheme });
            expect(await proposal(page).evaluate(o => [...o.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && getComputedStyle(n).overflowX === 'visible' && getComputedStyle(n).display !== 'inline')
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`))).toEqual([]);
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            if (process.env.SNIMKY_DIR) await page.screenshot({ path: `${process.env.SNIMKY_DIR}/material-nezapsano-de-${width}-${scheme}.png` });
        }
    });
}
