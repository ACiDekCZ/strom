import { test, expect, Page } from '@playwright/test';
import { fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE, type FakeMaterial } from './research-bridge.js';

/**
 * Parts of the agent's proposal left out and put back, the footer's sum, the photo enlarged in place of the list and
 * frames to confirm outside a sorting (199 §4–§9). A fake bridge, invented people. SHOTS=<folder> saves the pictures.
 */

const NOW = new Date('2026-12-24T10:30:00Z');
const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' };
const FEATURES = [...MATERIAL_FEATURES, 'material.edit', 'material.sort', 'material.decided', 'material.save', 'material.regions', 'material.houses', 'material.sort.what', 'material.save.regions'];
const BATCH = { id: 'b-12345678', name: 'Krabice od babičky', at: '2026-11-10T09:00:00Z' };
const frame = (n: number, o: Record<string, unknown> = {}) => ({
    id: `r${n}`, x: 0.1 * n, y: 0.2, w: 0.08, h: 0.1, kind: 'person', part: 'head', by: 'agent', state: 'proposal', confidence: 'high', ...o,
});
const FRAMES = [
    frame(1, { suggestPersonId: 'P0001', suggestSure: 'high' }), frame(2, { suggestPersonId: 'P0002', suggestSure: 'low' }),
    frame(3, { confidence: 'low' }), { ...frame(4, { kind: 'house', suggestHouseId: 'A0016', suggestSure: 'high' }), part: undefined },
];
/** 104 heads in four rows, six of them unsure. */
const GROUP = Array.from({ length: 104 }, (_, i) => frame(i + 1, {
    x: 0.03 + (i % 26) * 0.036, y: 0.25 + Math.floor(i / 26) * 0.12, w: 0.02, h: 0.035,
    ...(i < 3 ? { suggestPersonId: `P000${i + 1}`, suggestSure: 'high' } : {}), ...(i >= 98 ? { confidence: 'low' } : {}),
}));
const LONG = 'Erntedankfest in der Oberen Gemeinde';
const proposals = () => [
    { id: 'I0001', title: 'Harvest', kind: 'photo', date: '1931', links: [{ type: 'person', ref: 'P0001' }, { type: 'house', ref: 'A0016' }], why: 'Written on the back of the photo in pencil', sure: 'high', regions: FRAMES, regionsBase: '' },
    { id: 'I0002', title: LONG, date: '1912', links: ['P0001', 'P0002', 'P0003'].map(ref => ({ type: 'person', ref })), why: 'The caption names the couple', sure: 'medium', regions: GROUP, regionsBase: '' },
    { id: 'I0003', links: [], why: '', sure: 'high', regions: [frame(1), frame(2)], regionsBase: '' },
];

type Item = { id: string; regions?: Record<string, unknown>[] } & Record<string, unknown>;
const items = (m: FakeMaterial, n: number) => m.saves![n].items as Item[];
const win = (page: Page) => page.locator('#materials-modal');
const proposal = (page: Page) => page.locator('#material-sort-proposal');
const row = (page: Page, id: string) => proposal(page).locator(`.msp-row[data-id="${id}"]`);
const part = (page: Page, id: string, name: string) => row(page, id).locator(`[data-part="${name}"]`);
const tab = (page: Page, name: string) => proposal(page).locator(`.msp-tab[data-tab="${name}"]`);
const foot = (page: Page) => proposal(page).locator('.msp-write');
const zoom = (page: Page) => proposal(page).locator('.msp-zoom');

async function setup(page: Page, o: { lang?: string; width?: number; height?: number; sort?: boolean; both?: boolean; files?: ReturnType<typeof materialFile>[]; proposals?: unknown[] } = {}): Promise<FakeMaterial> {
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width: 1440, height: 900 });
    const m = fakeMaterial({ files: o.files ?? [1, 2, 3].map(n => materialFile(n, { batch: BATCH.id })), batches: [BATCH], people: { ...PEOPLE }, knownHouses: { A0016: 'horni lhota|16' }, sortProposals: (o.proposals ?? proposals()) as never });
    await fakeBridge(page, { accepts: ACCEPTS, features: FEATURES, material: m, treeGed: researchGed() });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await poll(page);
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    const strip = win(page).locator('.mw-sort--top');
    if (o.sort !== false) {
        await strip.locator('[data-sort="sort"]').click();
        if (o.both) await page.locator('.mdlg--sort .mdlg-sort-what input[type="checkbox"]').nth(1).check();
        await page.locator('.mdlg--sort .mdlg-sort-go').click();
        await expect(strip).toHaveAttribute('data-state', 'D');
    }
    if (o.lang) await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), o.lang);
    if (o.sort !== false) {
        await strip.locator('[data-sort="open"]').click();
        await expect(proposal(page)).toBeVisible();
    }
    if (o.width) await page.setViewportSize({ width: o.width, height: o.height ?? (o.width > 640 ? 900 : 844) });
    return m;
}

test('title, date and kind left out stay struck through, come back, and are not written; the sum follows at once', async ({ page }) => {
    const m = await setup(page);
    await expect(foot(page)).toHaveText(/^3 files, 103 frames and 5 names will be written\. 7 uncertain frames stay as proposals on the photo\.$/);
    await part(page, 'I0001', 'title').click();
    await expect(row(page, 'I0001').locator('.msp-title')).toHaveClass(/is-gone/);
    await expect(foot(page)).toContainText('Removed parts are not written.');
    // The focus stays on the same part, now Put back.
    await expect(part(page, 'I0001', 'title')).toBeFocused();
    await expect(part(page, 'I0001', 'title')).toHaveText('Put back');
    await page.keyboard.press('Enter');
    await expect(row(page, 'I0001').locator('.msp-title')).not.toHaveClass(/is-gone/);
    await expect(foot(page)).not.toContainText('Removed parts');
    for (const name of ['title', 'date', 'kind', 'link:person:P0001']) if (await part(page, 'I0001', name).count()) await part(page, 'I0001', name).click();
    await expect(row(page, 'I0001').locator('.msp-chip.is-gone').first()).toContainText('Put back');
    await part(page, 'I0001', 'kind').click();
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('1');
    expect(items(m, 0)[0]).toMatchObject({ id: 'I0001', kind: 'photo' });
    expect([items(m, 0)[0].title, items(m, 0)[0].date]).toEqual([undefined, undefined]);
    // The next row has the focus.
    await expect(row(page, 'I0002')).toBeFocused();
});

test('one frame left out on the enlarged photo and put back; what is left out is not written', async ({ page }) => {
    const m = await setup(page);
    await part(page, 'I0001', 'photo').click();
    await expect(zoom(page)).toBeVisible();
    await expect(proposal(page).locator('.msp-list')).toBeHidden();
    await expect(zoom(page).locator('.pr-frame')).toHaveCount(4);
    const first = zoom(page).locator('.pr-frame').first();
    await first.click();
    const bubble = zoom(page).locator('.msp-bubble');
    await expect(bubble).toBeVisible();
    await bubble.locator('.msp-region-toggle').click();
    await expect(zoom(page).locator('.pr-frame.is-gone')).toHaveCount(1);
    await expect(foot(page)).toContainText('3 files, 102 frames and 4 names');
    await zoom(page).locator('.pr-frame.is-gone').click();
    await bubble.locator('.msp-region-toggle').click();
    await expect(foot(page)).toContainText('3 files, 103 frames and 5 names');
    await zoom(page).locator('.pr-frame').nth(1).click();
    await bubble.locator('.msp-region-toggle').click();
    await zoom(page).locator('.msp-accept').click();
    await expect(tab(page, 'done')).toHaveText(/1/);
    expect(items(m, 0)[0].regions!.map(r => r.id)).toEqual(['r1', 'r3', 'r4']);
    // Accepted there: the photo of the next row follows.
    await expect(zoom(page).locator('.msp-zoom-where')).toContainText(LONG);
});

test('keyboard: the photo opens and closes with the focus back on it, Esc goes one step at a time', async ({ page }) => {
    await setup(page);
    await part(page, 'I0001', 'photo').focus();
    await page.keyboard.press('Enter');
    await expect(zoom(page)).toBeVisible();
    expect(await zoom(page).evaluate(z => z.contains(document.activeElement))).toBe(true);
    await zoom(page).locator('.pr-frame').first().focus();
    await page.keyboard.press('Enter');
    await expect(zoom(page).locator('.msp-bubble')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(zoom(page).locator('.msp-bubble')).toBeHidden();
    await expect(zoom(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(zoom(page)).toBeHidden();
    await expect(part(page, 'I0001', 'photo')).toBeFocused();
    await expect(proposal(page)).toBeVisible();
    // The keys of the list as before.
    await row(page, 'I0001').focus();
    await page.keyboard.press('ArrowDown');
    await expect(row(page, 'I0002')).toBeFocused();
    await page.keyboard.press('r');
    await expect(tab(page, 'done')).toContainText('1');
    await expect(row(page, 'I0003')).toBeFocused();
});

test('a group of 104: only the number on the preview, uncertain ones alone on the photo, up to 400 %', async ({ page }) => {
    await setup(page);
    await expect(row(page, 'I0002').locator('.msp-pcount')).toHaveText('104 heads');
    await part(page, 'I0002', 'photo').click();
    await expect(zoom(page).locator('.pr-frame')).toHaveCount(104);
    // Names of heads side by side do not cover one another; the focused frame says its own.
    await expect(zoom(page).locator('.pr-label')).toHaveCount(3);
    await expect(zoom(page).locator('.pr-label:visible')).toHaveCount(1);
    await zoom(page).locator('.pr-frame').nth(1).focus();
    await expect(zoom(page).locator('.pr-frame').nth(1).locator('.pr-label')).toBeVisible();
    await zoom(page).locator('.msp-zoom-only').click();
    await expect(zoom(page).locator('.msp-zoom-only')).toHaveAttribute('aria-pressed', 'true');
    await expect(zoom(page).locator('.pr-frame:not(.is-dim)')).toHaveCount(6);
    const more = zoom(page).getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 12 && await more.isEnabled(); i++) await more.click();
    await expect(zoom(page).locator('.msp-zoom-percent')).toHaveText(/400/);
});

test('edit: what was left out is offered with the file\'s own value and stays unwritten', async ({ page }) => {
    const m = await setup(page);
    await part(page, 'I0001', 'title').click();
    await row(page, 'I0001').locator('.msp-edit').click();
    await expect(row(page, 'I0001').locator('input').nth(1)).not.toHaveValue('Harvest');
    await row(page, 'I0001').locator('.msp-main .is-primary').click();
    await expect(tab(page, 'done')).toContainText('1');
    expect(items(m, 0)[0].title).toBeUndefined();
    expect(items(m, 0)[0].date).toBe('1931');
});

test('frames to confirm outside a sorting: the strip, the window, accepted and turned down', async ({ page }) => {
    const kept = frame(8, { state: 'confirmed', by: 'user', confidence: undefined });
    const files = [1, 2, 3].map(n => materialFile(n, {
        title: `Photo ${n}`, date: '1930', kind: 'photo', persons: ['P0001'], state: 'assigned', ...(n < 3 ? { regions: [frame(1), frame(2, { confidence: 'low' }), kept], regionsVersion: 'abcdefabcdef' } : {}),
    } as never));
    const m = await setup(page, { sort: false, files });
    const strip = win(page).locator('.mw-sort--top');
    await expect(strip).toHaveAttribute('data-state', 'G');
    await expect(strip).toContainText('Frames to confirm: 2 photos');
    await strip.locator('[data-sort="regions"]').click();
    await expect(proposal(page).locator('.mdlg-title')).toHaveText('Frames to confirm');
    await expect(foot(page)).toContainText('2 photos and 2 frames');
    await expect(proposal(page).locator('.msp-x')).toHaveCount(0);
    await row(page, 'I0001').locator('.msp-accept').click();
    await expect(tab(page, 'done')).toContainText('1');
    expect(items(m, 0)[0].regions!.map(r => [r.id, r.state])).toEqual([['r8', 'confirmed'], ['r1', 'confirmed'], ['r2', 'proposal']]);
    expect(items(m, 0)[0].title).toBeUndefined();
    await row(page, 'I0002').locator('.msp-reject').click();
    await expect(tab(page, 'done')).toContainText('2');
    expect(items(m, 1)[0].regions!.map(r => r.id)).toEqual(['r8']);
    // Turned down, and back: the photo has its proposals again.
    await tab(page, 'done').click();
    await row(page, 'I0002').locator('.msp-undo').click();
    await expect(tab(page, 'proposals')).toContainText('1');
    expect(m.files.find(f => f.id === 'I0002')!.regions!.map(r => r.id).sort()).toEqual(['r1', 'r2', 'r8']);
});

test('frames asked for and none found: said once over the rows', async ({ page }) => {
    await setup(page, { both: true, proposals: [{ id: 'I0002', title: 'At the well', links: [], why: '', sure: 'high' }] });
    await expect(proposal(page).locator('.msp-noregions')).toHaveText('No heads or houses in the photos.');
    await expect(foot(page)).toContainText('1 file will be written');
});

const spills = (page: Page) => proposal(page).evaluate(o => [...o.querySelectorAll<HTMLElement>('*')]
    // A label over a frame reaches out of it, cut by the scene.
    .filter(n => !n.closest('.pr-frame') && n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && getComputedStyle(n).overflowX === 'visible' && getComputedStyle(n).display !== 'inline')
    .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));

for (const [width, height, lang] of [[1440, 900, 'de'], [1024, 900, 'de'], [390, 844, 'de'], [844, 390, 'de'], [1440, 900, 'cs'], [390, 844, 'cs']] as const) {
    test(`${lang} at ${width}×${height}: the list and the enlarged photo, nothing spills`, async ({ page }) => {
        await setup(page, { lang, width, height });
        await part(page, 'I0001', 'date').click();
        for (const [view, open] of [['okno', null], ['zvetseni', 'I0002']] as const) {
            if (open) await part(page, open, 'photo').click();
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                expect(await spills(page)).toEqual([]);
                if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${view}-${lang}-${width}-${scheme}.png` });
            }
        }
        if (height < 500) {
            const box = await zoom(page).locator('.msp-zoom-scene').boundingBox();
            expect(box!.height).toBeGreaterThan(height / 4);
        }
    });
}

test('touch: × of a title and a chip, the frames link and the steps are 44 px to tap', async ({ page }) => {
    await setup(page);
    // Only the styles turn to touch: to the app a computer that became a phone has no bridge, and its next poll would
    // draw the rows plain in the middle of the test.
    await page.evaluate(() => {
        const real = window.matchMedia.bind(window);
        window.matchMedia = q => real(q.includes('pointer: coarse') ? 'not all' : q);
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1024, height: 900, deviceScaleFactor: 1, mobile: true });
    // The styles are the touch ones.
    await expect.poll(() => proposal(page).locator('.msp-accept').first().evaluate(el => el.getBoundingClientRect().height)).toBeGreaterThanOrEqual(43);
    /** The control's own box with what its ::after adds around it. */
    const tap = (sel: string) => proposal(page).locator(sel).first().evaluate(el => {
        const r = el.getBoundingClientRect();
        const a = getComputedStyle(el, '::after');
        const grow = a.content !== 'none' && a.position === 'absolute' ? -parseFloat(a.top) * 2 : 0;
        return { w: r.width + grow, h: r.height + grow };
    });
    for (const sel of ['.msp-x', '.msp-chip-x', '.msp-reg-toggle', '.msp-accept']) {
        const t = await tap(sel);
        expect(t.h, sel).toBeGreaterThanOrEqual(43);
        expect(t.w, sel).toBeGreaterThanOrEqual(38);
    }
    await part(page, 'I0002', 'photo').click();
    for (const sel of ['.msp-zoom-step', '.msp-zoom-only']) expect((await tap(sel)).h, sel).toBeGreaterThanOrEqual(44);
});

test('a head confirmed without a name: the agent\'s name is offered in Who is in the photos and written once chosen', async ({ page }) => {
    const m = await setup(page, { proposals: [proposals()[0]] });
    await row(page, 'I0001').getByRole('button', { name: /^Accept/ }).click();
    await expect.poll(() => m.saves?.length).toBe(1);
    expect(items(m, 0)[0].regions!.find(r => r.id === 'r2')).toMatchObject({ state: 'confirmed' });
    expect(items(m, 0)[0].regions!.find(r => r.id === 'r2')).not.toHaveProperty('personId');
    await proposal(page).locator('.msp-who').click();
    const list = page.locator('.who-list');
    await expect(list.locator('.who-section').first()).toHaveText('Possible name from the agent');
    await expect(list).toContainText('Anna Svobodová');
    await expect(list).toContainText('Written on the back of the photo in pencil');
    expect(m.saves).toHaveLength(1);
    await page.keyboard.press('1');
    await expect.poll(() => m.files[0].regions?.find(r => r.id === 'r2')).toMatchObject({ state: 'confirmed', personId: 'P0002' });
});
