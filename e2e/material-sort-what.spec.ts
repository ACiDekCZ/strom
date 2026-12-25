import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeMaterial, fakeRegionsAuto, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE,
    FakeBridge, FakeMaterial, FakeMaterialFile,
} from './research-bridge.js';
import { seedSetting } from './helpers.js';

/**
 * Process with the agent (spec 199 §1, §2, §10): one action for details and
 * frames, what the agent does chosen in its dialog; sent in two clicks as the
 * research's setting says; "Same next time" writes the setting only when
 * ticked; an older research keeps its words, its dialog and its request.
 * Invented data.
 */

const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek' };
const OLDER = [...MATERIAL_FEATURES, 'material.edit', 'material.save', 'material.sort', 'material.regions', 'material.regions.find', 'regions.auto', 'task.instruction'];
const FEATURES = [...OLDER, 'material.sort.what', 'material.save.regions'];
const BATCH = { id: 'b-12345678', name: 'Krabice od babičky', at: '2026-11-10T09:00:00Z' };
const DONE = { title: 'A wedding', kind: 'photo' as const, date: '1924', persons: ['P0001'], batch: BATCH.id };

/** 1–2 new photos, 3 a photo with details and no frame, 4 one with everything, 5 a PDF. */
const files = (): FakeMaterialFile[] => [
    materialFile(1, { batch: BATCH.id }), materialFile(2, { batch: BATCH.id }), materialFile(3, DONE),
    materialFile(4, { ...DONE, regionsLooked: '2026-12-01T10:00:00Z' }),
    materialFile(5, { batch: BATCH.id, name: 'letter.pdf', mime: 'application/pdf' }),
];

const win = (page: Page) => page.locator('#materials-modal');
const strip = (page: Page) => win(page).locator('.mw-sort--top');
const dialog = (page: Page) => page.locator('.mdlg--sort');
const data = (page: Page) => dialog(page).locator('#mdlg-sort-data');
const frames = (page: Page) => dialog(page).locator('#mdlg-sort-regions');
const scope = (page: Page, id: string) => dialog(page).locator(`[data-scope="${id}"]`);
const go = (page: Page) => dialog(page).locator('.mdlg-sort-go');

async function setup(page: Page, opts: { features?: string[]; auto?: boolean; files?: FakeMaterialFile[]; lang?: string } = {}):
    Promise<{ bridge: FakeBridge; material: FakeMaterial; settings: ReturnType<typeof fakeRegionsAuto> }> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    const material = fakeMaterial({ files: opts.files ?? files(), batches: [BATCH], people: PEOPLE });
    const settings = fakeRegionsAuto(opts.auto ?? false);
    const bridge = await fakeBridge(page, { accepts: ACCEPTS, features: opts.features ?? FEATURES, material, treeGed: researchGed(), regionsAuto: settings });
    await openResearch(page, { media: true });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await poll(page);
    await openWindow(page);
    return { bridge, material, settings };
}

async function openWindow(page: Page): Promise<void> {
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await expect(win(page).locator('.mw-canvas .mw-tile').first()).toBeVisible();
}

/** The dialog over files selected by their numbers. */
async function select(page: Page, ...numbers: number[]): Promise<void> {
    await page.evaluate((ids) => {
        type Item = { file?: { id: string } };
        const ui = window.Strom.UI as unknown as {
            materialsContext(): { treeId: string }; materialSortItemMap(t: string): Map<string, Item>;
            openSortDialog(t: { items: Item[]; batch: null; selection: true }): void;
        };
        const all = [...ui.materialSortItemMap(ui.materialsContext().treeId).values()];
        ui.openSortDialog({ items: all.filter(i => ids.includes(i.file?.id ?? '')), batch: null, selection: true });
    }, numbers.map(n => `I${String(n).padStart(4, '0')}`));
    await expect(dialog(page)).toBeVisible();
}

test.describe('Process with the agent', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('two clicks: details as today; with the research\'s setting on, frames too @smoke', async ({ page }) => {
        const { material, settings } = await setup(page, { auto: true });
        const btn = strip(page).locator('[data-sort="sort"]');
        await expect(btn).toContainText('Process with the agent…');
        await btn.click();
        await expect(data(page)).toBeChecked();
        await expect(frames(page)).toBeChecked();
        await expect(dialog(page).locator('.mdlg-sort-same')).toBeHidden();
        await go(page).click();
        await expect(dialog(page)).toHaveCount(0);
        expect(material.sorts).toHaveLength(1);
        expect(material.sorts![0]).toMatchObject({ what: ['data', 'regions'] });
        expect(settings.posts).toHaveLength(0);
    });

    test('Same next time: offered when the frames were chosen otherwise, written only when ticked', async ({ page }) => {
        const { material, settings } = await setup(page);
        const same = dialog(page).locator('.mdlg-sort-same');
        await strip(page).locator('[data-sort="sort"]').click();
        await expect(frames(page)).not.toBeChecked();
        await expect(same).toBeHidden();
        await frames(page).click();
        await expect(same).toBeVisible();
        await expect(same.locator('input')).not.toBeChecked();
        // Changed back: nothing to keep, and the tick does not stay behind.
        await same.locator('input').check();
        await frames(page).click();
        await expect(same).toBeHidden();
        await frames(page).click();
        await expect(same.locator('input')).not.toBeChecked();
        await go(page).click();
        await expect(dialog(page)).toHaveCount(0);
        expect(material.sorts![0]).toMatchObject({ what: ['data', 'regions'] });
        expect(settings.posts).toHaveLength(0);
    });

    test('Same next time ticked: the setting is written once the files are on their way', async ({ page }) => {
        const { material, settings } = await setup(page);
        await strip(page).locator('[data-sort="sort"]').click();
        await frames(page).click();
        await dialog(page).locator('.mdlg-sort-same input').check();
        await go(page).click();
        await expect(dialog(page)).toHaveCount(0);
        await expect.poll(() => settings.posts).toEqual([{ auto: true }]);
        expect(material.sorts).toHaveLength(1);
    });

    test('Photos without frames: frames only; back, the dialog is as it came; the last option stays on', async ({ page }) => {
        const { material } = await setup(page);
        await select(page, 1, 2);
        await expect(scope(page, 'frames').locator('.mdlg-scope-n')).toHaveText('3');
        await scope(page, 'frames').click();
        await expect(frames(page)).toBeChecked();
        await expect(data(page)).not.toBeChecked();
        await expect(frames(page)).toHaveAttribute('aria-disabled', 'true');
        await frames(page).click({ force: true });
        await expect(frames(page)).toBeChecked();
        await expect(dialog(page).locator('#mdlg-sort-regions-hint')).toContainText('At least one option stays on.');
        await scope(page, 'selection').click();
        await expect(data(page)).toBeChecked();
        await expect(frames(page)).not.toBeChecked();
        await scope(page, 'frames').click();
        await go(page).click();
        await expect(dialog(page)).toHaveCount(0);
        expect(material.sorts![0]).toMatchObject({ what: ['regions'], ids: ['I0001', 'I0002', 'I0003'] });
    });

    test('a selection without a photo has no frames to offer; one with everything sends nothing', async ({ page }) => {
        const { material } = await setup(page, { auto: true });
        await select(page, 5);
        await expect(frames(page)).toBeDisabled();
        await expect(frames(page)).not.toBeChecked();
        await expect(dialog(page).locator('#mdlg-sort-regions-hint')).toHaveText('There is no photo in the selection.');
        await page.keyboard.press('Escape');
        await expect(dialog(page)).toHaveCount(0);
        await select(page, 4);
        await expect(dialog(page).locator('.mdlg-sort-nothing')).toHaveText('The selected files already have everything the agent proposes.');
        await expect(go(page)).toBeDisabled();
        await page.keyboard.press('Escape');
        expect(material.sorts ?? []).toHaveLength(0);
    });

    test('a batch where only frames are missing offers it in its menu', async ({ page }) => {
        await setup(page, { files: [materialFile(1, DONE), materialFile(2, DONE)] });
        await win(page).locator('[data-mw="batch-menu"]').first().click();
        await expect(page.locator('.materials-item-menu-row[data-action="sort"]')).toContainText('Process with the agent…');
    });

    test('an older research: its words, its dialog without the options, a request without `what`', async ({ page }) => {
        const { material } = await setup(page, { features: OLDER, auto: true });
        const btn = strip(page).locator('[data-sort="sort"]');
        await expect(btn).toContainText('Sort with the agent…');
        await btn.click();
        await expect(dialog(page)).toContainText('Sort with the agent · 3 files');
        await expect(dialog(page).locator('.mdlg-sort-what, [data-scope="frames"]')).toHaveCount(0);
        await go(page).click();
        await expect(dialog(page)).toHaveCount(0);
        expect(material.sorts).toHaveLength(1);
        expect(material.sorts![0]).not.toHaveProperty('what');
    });
});

test.describe('Process with the agent: sizes', () => {
    for (const lang of ['cs', 'en', 'de', 'pl']) {
        test(`at 1366 × 768 in ${lang} the dialog needs no scrolling`, async ({ page }) => {
            await page.setViewportSize({ width: 1366, height: 768 });
            await setup(page, { lang, auto: true, files: [...files(), ...Array.from({ length: 9 }, (_, i) => materialFile(i + 6, { batch: BATCH.id }))] });
            await select(page, 1, 2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14);
            const still = () => dialog(page).evaluate(box => {
                const body = box.querySelector('.mdlg-body')!;
                return { scrolls: body.scrollHeight - body.clientHeight, inside: box.querySelector('.mdlg-foot')!.getBoundingClientRect().bottom <= innerHeight };
            });
            expect(await still()).toEqual({ scrolls: 0, inside: true });
            // Its longest state: details only, the reason of the locked option and Same next time.
            await frames(page).click();
            await expect(dialog(page).locator('.mdlg-sort-same')).toBeVisible();
            expect(await still()).toEqual({ scrolls: 0, inside: true });
        });
    }

    for (const width of [1440, 1024, 800]) {
        test(`the German selection bar at ${width} fits: the lesser actions go to ⋯`, async ({ page }) => {
            await page.setViewportSize({ width, height: 800 });
            await setup(page, { lang: 'de' });
            await win(page).locator('[data-mw="select"]').click();
            await page.keyboard.press('ControlOrMeta+a');
            const bar = win(page).locator('.mw-selbar');
            const inBar = (id: string) => bar.locator(`[data-mw="${id}"]`);
            for (const id of ['sel-review', 'sel-attach', 'sel-list', 'sel-more']) await expect(inBar(id)).toBeVisible();
            expect(await bar.evaluate(b => [b, ...b.querySelectorAll('.mw-selcount, .mw-selclear, .mw-selbtn')]
                .filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className))).toEqual([]);
            // In order: the task first, then the date, the kind, the title, the agent's processing (spec 191 §11); what is not in the bar is in ⋯.
            const order = ['sel-task', 'sel-date', 'sel-kind', 'sel-title', 'sel-sort'];
            const here = await Promise.all(order.map(async id => await inBar(id).count() > 0));
            expect(here).toEqual([...here].sort((a, b) => Number(a) - Number(b)));
            await inBar('sel-more').click();
            for (const [i, id] of order.entries()) await expect(page.locator(`.mw-pop-selMenu [data-action="${id}"]`)).toHaveCount(here[i] ? 0 : 1);
        });
    }
});
