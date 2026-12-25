import { test, expect, Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    fakeBridge, fakeMaterial, materialFile, MATERIAL_FEATURES, openResearch, poll, researchGed, UUID, BRIDGE,
    FakeBridge, FakeMaterial, FakeMaterialFile,
} from './research-bridge.js';
import { seedSetting } from './helpers.js';

/**
 * Who is in the photos (spec 199 §7): the confirmed heads without a name one
 * after another — photos with the fewest first, from the left; nothing chosen
 * beforehand, the name the agent proposed only offered; the keys alone are
 * enough; written photo by photo with one Undo each; skipped heads wait; an
 * older research shows nothing of it. Invented data.
 *
 * WHO_SNAPS=<folder>: the layout check's shots (cs, de, 1440 / 1024 / 390,
 * light and dark).
 */

const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const OLDER = [...MATERIAL_FEATURES, 'material.edit', 'material.save', 'material.sort', 'material.regions', 'material.regions.find', 'regions.auto', 'task.instruction'];
const FEATURES = [...OLDER, 'material.sort.what', 'material.save.regions'];
const BATCH = { id: 'b-12345678', name: 'Krabice od babičky', at: '2026-11-10T09:00:00Z' };
const LONG = 'Bohumila Kvitelková-Prouzalová';
/** One more person of the research, with a long name. */
const EXTRA = ['0 @P0004@ INDI', `1 NAME Bohumila /Kvitelková-Prouzalová/`, '1 SEX F', '1 BIRT', '2 DATE 1926', '1 REFN P0004', '2 TYPE strom-research'];

type Region = NonNullable<FakeMaterialFile['regions']>[number];
const head = (id: string, x: number, over: Record<string, unknown> = {}): Region =>
    ({ id, x, y: 0.3, w: 0.08, h: 0.14, kind: 'person', part: 'head', by: 'user', state: 'confirmed', ...over }) as unknown as Region;
const withHeads = (n: number, regions: Region[], over: Partial<FakeMaterialFile> = {}): FakeMaterialFile =>
    materialFile(n, { batch: BATCH.id, title: `Photo ${n}`, kind: 'photo', date: '1924', regions, regionsVersion: `00000000000${n}`, ...over });

/** 1: two heads and two people at it; 2: one head, nobody; 3: a group of five; 4: all named; 5: only a proposal. */
const files = (): FakeMaterialFile[] => [
    withHeads(1, [head('rb', 0.45), head('ra', 0.25)], { title: 'Svatba v Čapkově', persons: ['P0001', 'P0002'] }),
    withHeads(2, [head('r1', 0.45)]),
    withHeads(3, [0.05, 0.25, 0.45, 0.65, 0.85].map((x, i) => head(`r${i + 1}`, x)), { title: 'Slavnostní shromáždění hasičského sboru' }),
    withHeads(4, [head('r1', 0.45, { personId: 'P0001' })], { persons: ['P0001'] }),
    withHeads(5, [head('r1', 0.45, { by: 'agent', state: 'proposal', suggestPersonId: 'P0003', confidence: 'high' })]),
];

const win = (page: Page) => page.locator('#materials-modal');
const who = (page: Page) => page.locator('.mdlg--who');
const search = (page: Page) => who(page).locator('.mdlg-attach-search');
const count = (page: Page) => who(page).locator('.who-right .who-count');
const list = (page: Page) => who(page).locator('.who-list');
const names = (page: Page) => list(page).locator('.nm').allTextContents();
const sections = (page: Page) => list(page).locator('.who-section').allTextContents();
const personsOf = (f: FakeMaterialFile) => Object.fromEntries((f.regions ?? []).map(r => [r.id, (r as { personId?: string }).personId ?? null]));

/** The photos as pictures of a group (the fake bridge's are one colour). */
async function pictures(page: Page): Promise<void> {
    const people = [0.09, 0.29, 0.49, 0.69, 0.89].map(x => `<g transform="translate(${x * 1200} 0)"><path d="M-80 900V560q0-90 80-90t80 90V900z" fill="#4c463d"/><circle cy="333" r="52" fill="#e3d6c0"/><circle cx="-18" cy="325" r="6" fill="#3a342c"/><circle cx="18" cy="325" r="6" fill="#3a342c"/><path d="M-20 355q20 14 40 0" stroke="#3a342c" stroke-width="5" fill="none"/></g>`).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#a89f8d"/>${people}</svg>`;
    await page.route(/\/media\/[0-9a-f]+\?.*file=1/, route => route.fulfill({ status: 200, contentType: 'image/svg+xml', headers: { 'access-control-allow-origin': '*' }, body: svg }));
}

async function setup(page: Page, opts: { features?: string[]; files?: FakeMaterialFile[]; lang?: string; dark?: boolean } = {}):
    Promise<{ bridge: FakeBridge; material: FakeMaterial }> {
    if (opts.lang) await seedSetting(page, 'language', opts.lang);
    const material = fakeMaterial({ files: opts.files ?? files(), batches: [BATCH], people: { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek', P0004: LONG } });
    const ged = researchGed(undefined, EXTRA);
    const bridge = await fakeBridge(page, { accepts: ACCEPTS, features: opts.features ?? FEATURES, material, treeGed: ged });
    await pictures(page);
    await openResearch(page, { media: true, ged });
    if (opts.dark) await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
    await poll(page);
    await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
    await expect(win(page).locator('.mw-canvas .mw-tile').first()).toBeVisible();
    return { bridge, material };
}

const entry = (page: Page) => win(page).locator('[data-mw="who"]');
async function start(page: Page): Promise<void> {
    await entry(page).click();
    await expect(who(page)).toBeVisible();
}

test.describe('Who is in the photos', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('by the keys alone: typing searches, numbers choose, a photo is written at once when left, Esc ends @smoke', async ({ page }) => {
        const { material } = await setup(page);
        await entry(page).focus();
        await page.keyboard.press('Enter');
        await expect(who(page).locator('.mdlg-sub')).toHaveText('8 heads without a name');
        // The photo with one head first; nobody to offer, nothing chosen: Enter does nothing.
        await expect(count(page)).toHaveText('Head 1 of 1 · photo 1 of 3');
        await expect(list(page)).toContainText('Neither the agent nor the photo offers a name.');
        await expect(who(page).locator('.who-head img')).toBeVisible();
        await page.keyboard.press('Enter');
        await expect(count(page)).toHaveText('Head 1 of 1 · photo 1 of 3');
        // A letter goes to the search, digits there are text; Esc empties it, the numbers choose again.
        await page.keyboard.type('Jan1');
        await expect(search(page)).toBeFocused();
        await expect(search(page)).toHaveValue('Jan1');
        await page.keyboard.press('Escape');
        await expect(search(page)).toHaveValue('');
        await expect(list(page)).toBeFocused();
        await page.keyboard.type('Jan');
        await expect(list(page).locator('.mdlg-pick.is-focus .nm')).toHaveText('Jan Fíšek');
        await page.keyboard.press('Enter');
        // The next photo, from the left; the first one written.
        await expect(count(page)).toHaveText('Head 1 of 2 · photo 2 of 3');
        await expect.poll(() => material.regionWrites?.length ?? 0).toBe(1);
        expect(personsOf(material.files[1])).toEqual({ r1: 'P0003' });
        expect(await sections(page)).toEqual(['People of the photo without a frame', 'Recently chosen']);
        expect(await names(page)).toEqual(['Josef Fíšek', 'Anna Svobodová', 'Jan Fíšek']);
        await page.keyboard.press('1');
        // Someone framed on the photo is not offered again.
        await expect(count(page)).toHaveText('Head 2 of 2 · photo 2 of 3');
        expect(await names(page)).toEqual(['Anna Svobodová', 'Jan Fíšek']);
        // Nothing of an unfinished photo is written.
        expect(material.regionWrites).toHaveLength(1);
        await page.keyboard.press('ArrowDown');
        await page.keyboard.press('Enter');
        await expect(count(page)).toHaveText('Head 1 of 5 · photo 3 of 3');
        await expect.poll(() => material.regionWrites?.length ?? 0).toBe(2);
        expect(personsOf(material.files[0])).toEqual({ ra: 'P0001', rb: 'P0002' });
        // Skipping and back; then the end.
        await page.keyboard.press('ArrowRight');
        await expect(count(page)).toHaveText('Head 2 of 5 · photo 3 of 3');
        await page.keyboard.press('ArrowLeft');
        await expect(count(page)).toHaveText('Head 1 of 5 · photo 3 of 3');
        await page.keyboard.press('ArrowRight');
        await expect(who(page).locator('.who-named')).toHaveText('3 named');
        await page.keyboard.press('Escape');
        await expect(who(page).locator('.msp-end-title')).toHaveText('3 of 8 named.');
        expect(material.regionWrites).toHaveLength(2);
        await page.keyboard.press('Enter');
        await expect(who(page)).toHaveCount(0);
        await expect(entry(page)).toBeFocused();
    });

    test('back across photos takes a written name back; Undo of a photo gives the whole photo back', async ({ page }) => {
        const { material } = await setup(page);
        await start(page);
        await page.keyboard.type('Jan');
        await page.keyboard.press('Enter');
        await expect.poll(() => personsOf(material.files[1])).toEqual({ r1: 'P0003' });
        expect(material.files[1].persons).toEqual(['P0003']);
        await page.keyboard.press('ArrowLeft');
        await expect(count(page)).toHaveText('Head 1 of 1 · photo 1 of 3');
        await expect(who(page).locator('.who-named')).toHaveText('0 named');
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => personsOf(material.files[1])).toEqual({ r1: null });
        // The naming put them at the photo: they go with it.
        await expect.poll(() => material.files[1].persons).toEqual([]);
        // Both people of the second photo, one write, one Undo.
        await page.keyboard.press('1');
        await page.keyboard.press('1');
        await expect.poll(() => personsOf(material.files[0])).toEqual({ ra: 'P0001', rb: 'P0002' });
        const toast = page.locator('.toast', { hasText: '2 named' });
        await expect(toast).toBeVisible();
        await toast.getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => personsOf(material.files[0])).toEqual({ ra: null, rb: null });
        await expect(who(page).locator('.who-named')).toHaveText('0 named');
        // They were at the photo before: they stay.
        expect(material.files[0].persons).toEqual(['P0001', 'P0002']);
        expect(material.assigns).toHaveLength(1);
    });

    test('Undo of a name: the person goes off the photo only when the naming put them there and no other frame names them', async ({ page }) => {
        const { material } = await setup(page);
        const write = (n: string, frames: Record<string, string>) => page.evaluate(async ({ n, frames }) => {
            type Region = { id: string; personId?: string };
            type Item = { file: { id: string } };
            const ui = window.Strom.UI as unknown as {
                materialsContext(): { treeId: string }; materialSortItemMap(t: string): Map<string, Item>; materialPhotoRegions(i: Item, ctx: unknown): Region[];
                writePhotoRegions(i: Item, before: Region[], after: Region[], o: unknown): Promise<boolean>;
            };
            const person = (ref: string) => (Object.values(window.Strom.DataManager.getData().persons) as { id: string; refn?: string }[]).find(p => p.refn === ref)!.id;
            const item = ui.materialSortItemMap(ui.materialsContext().treeId).get(n)!;
            const before = ui.materialPhotoRegions(item, ui.materialsContext());
            return ui.writePhotoRegions(item, before, before.map(r => frames[r.id] ? { ...r, personId: person(frames[r.id]) } : r), { undoToast: { text: `Named ${n} ${Object.keys(frames).join()}` } });
        }, { n, frames });
        const undo = (n: string) => page.locator('.toast', { hasText: `Named ${n}` }).getByRole('button', { name: 'Undo' }).click();
        expect(await write('I0003', { r1: 'P0003' })).toBe(true);
        expect(material.files[2].persons).toEqual(['P0003']);
        // The same person on a second frame: that naming added nobody, its Undo takes nobody off.
        await write('I0003', { r2: 'P0003' });
        await undo('I0003 r2');
        await expect.poll(() => personsOf(material.files[2]).r2).toBeNull();
        expect(material.files[2].persons).toEqual(['P0003']);
        expect(material.assigns).toHaveLength(0);
        await write('I0002', { r1: 'P0002' });
        expect(material.files[1].persons).toEqual(['P0002']);
        await undo('I0002 r1');
        await expect.poll(() => material.files[1].persons).toEqual([]);
        expect(personsOf(material.files[1])).toEqual({ r1: null });
    });

    test('the agent\'s name is only offered: confirmed frames stay without it until it is chosen', async ({ page }) => {
        const { material } = await setup(page);
        await page.evaluate(async () => {
            type Item = { file?: { id: string } };
            const ui = window.Strom.UI as unknown as {
                materialsContext(): { treeId: string }; materialSortItemMap(t: string): Map<string, Item>; confirmAllRegionProposals(i: Item): Promise<void>;
            };
            await ui.confirmAllRegionProposals(ui.materialSortItemMap(ui.materialsContext().treeId).get('I0005')!);
        });
        await expect.poll(() => material.files[4].regions?.[0]).toMatchObject({ state: 'confirmed' });
        expect(personsOf(material.files[4])).toEqual({ r1: null });
        await start(page);
        await page.keyboard.press('ArrowRight');
        await expect(who(page).locator('.who-cap')).toContainText('Photo 5');
        expect(await sections(page)).toEqual(['Possible name from the agent']);
        await expect(list(page).locator('.is-focus')).toHaveCount(0);
        await page.keyboard.press('1');
        await expect.poll(() => personsOf(material.files[4])).toEqual({ r1: 'P0003' });
    });

    test('Not a person takes the frame away, Skip photo goes on; skipped heads wait for the next opening', async ({ page }) => {
        const { material } = await setup(page);
        await start(page);
        await who(page).locator('.who-not-person').click();
        await expect.poll(() => material.files[1].regions ?? []).toEqual([]);
        await who(page).locator('.who-skip-photo').click();
        await expect(count(page)).toHaveText('Head 1 of 5 · photo 3 of 3');
        await who(page).locator('.who-done').click();
        await expect(who(page).locator('.msp-end-title')).toHaveText('0 of 8 named.');
        await who(page).locator('.who-close').click();
        await start(page);
        await expect(count(page)).toHaveText('Head 1 of 5 · photo 1 of 1');
        // Nothing decided: Done closes at once.
        await who(page).locator('.who-done').click();
        await expect(who(page)).toHaveCount(0);
    });

    test('a refused write is said and not counted; Try again writes it', async ({ page }) => {
        const { material } = await setup(page);
        await start(page);
        material.busyTimes = 1000;
        await page.keyboard.type('Jan');
        await page.keyboard.press('Enter');
        await expect(who(page).locator('.who-named')).toHaveText('0 named');
        expect(personsOf(material.files[1])).toEqual({ r1: null });
        await expect(page.locator('.toast').getByRole('button', { name: 'Try again' })).toBeVisible();
        material.busyTimes = 0;
        await page.locator('.toast').getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => personsOf(material.files[1])).toEqual({ r1: 'P0003' });
        await expect(who(page).locator('.who-named')).toHaveText('1 named');
    });

    test('a photo of the tree itself: a new person by typing, one undo step, its toast over the window', async ({ page }) => {
        await setup(page, { files: [files()[3]] });
        const id = await page.evaluate(() => {
            const c = document.createElement('canvas');
            c.width = 600; c.height = 400;
            c.getContext('2d')!.fillRect(0, 0, 600, 400);
            const dm = window.Strom.DataManager;
            const jan = dm.getAllPersons().find(p => p.firstName === 'Jan')!;
            const att = dm.addAttachment(jan.id, { name: 'u-lesa.jpg', mimeType: 'image/jpeg', dataUrl: c.toDataURL('image/jpeg', 0.8), sizeBytes: 6000 } as never)!;
            dm.setMediaRegions(att.id, [{ id: 'r1', x: 0.3, y: 0.3, w: 0.1, h: 0.2, kind: 'person', part: 'head', by: 'user', state: 'confirmed' }] as never);
            return att.id as string;
        });
        const frame = () => page.evaluate((id) => {
            const dm = window.Strom.DataManager;
            const r = dm.getMedia(id as never)?.regions?.[0] as unknown as { personId?: string } | undefined;
            return r?.personId ? dm.getPerson(r.personId as never)?.lastName ?? '?' : null;
        }, id);
        await start(page);
        await expect(count(page)).toHaveText('Head 1 of 1 · photo 1 of 1');
        await page.keyboard.type('Otylie Vrbecká');
        await expect(list(page).locator('.is-focus .nm')).toContainText('Otylie Vrbecká');
        await page.keyboard.press('Enter');
        await expect(who(page).locator('.msp-end-title')).toHaveText('1 of 1 named.');
        expect(await frame()).toBe('Vrbecká');
        const undo = page.locator('.undo-toast.show', { hasText: '1 named' }).getByRole('button', { name: 'Undo' });
        await expect(undo).toBeVisible({ timeout: 10_000 });
        await undo.click({ timeout: 3000 });
        await expect.poll(frame).toBeNull();
    });

    test('all named: said so; the selection and the batch offer it too', async ({ page }) => {
        await setup(page, { files: [files()[3]] });
        // Nothing to name: no link among the filters.
        await expect(entry(page)).toHaveCount(0);
        await win(page).locator('[data-mw="select"]').click();
        await win(page).locator('.mw-canvas .mw-tile').first().click();
        await win(page).locator('[data-mw="sel-more"]').click();
        await page.locator('[data-action="sel-who"]').click();
        await expect(who(page).locator('.msp-end-title')).toHaveText('All heads have a name.');
        await who(page).locator('.who-close').click();
        await expect(who(page)).toHaveCount(0);
    });

    for (const [lang, title] of [['en', 'The research has no files yet'], ['de', 'In der Forschung sind noch keine Dateien']] as const) {
        test(`${lang}: materials without a file say so, no filters and nothing to name`, async ({ page }) => {
            const material = fakeMaterial({ files: [], batches: [], people: {} });
            await seedSetting(page, 'language', lang);
            await fakeBridge(page, { accepts: ACCEPTS, features: FEATURES, material, treeGed: researchGed() });
            await openResearch(page, { media: true });
            await page.evaluate(({ uuid, base, accepts }) => {
                localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
            }, { uuid: UUID, base: BRIDGE, accepts: ACCEPTS });
            await poll(page);
            await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
            for (const width of [1440, 1024, 390]) {
                await page.setViewportSize({ width, height: 844 });
                await expect(win(page).locator('.mw-empty-title')).toHaveText(title);
                await expect(win(page).locator('.mw-tools')).toBeHidden();
                await expect(entry(page)).toHaveCount(0);
                expect(await win(page).evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
                if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/6-empty-${lang}-${width}.png` });
            }
        });
    }

    test('an older research shows nothing of it', async ({ page }) => {
        await setup(page, { features: OLDER });
        await expect(entry(page)).toHaveCount(0);
        await page.evaluate(() => (window.Strom.UI as unknown as { openPhotoWho(i: unknown[]): void }).openPhotoWho([]));
        await expect(who(page)).toHaveCount(0);
    });
});

/** The layout check (role app): nothing overflows, nothing is cut; shots for the package. */
test.describe('Who is in the photos, layout', () => {
    const dir = process.env.WHO_SNAPS;
    test.skip(!dir, 'WHO_SNAPS not set');
    for (const lang of ['cs', 'de']) for (const [w, hgt] of [[1440, 900], [1024, 768], [390, 844]] as const) for (const dark of [false, true]) {
        test(`${lang} ${w} ${dark ? 'dark' : 'light'}`, async ({ page }) => {
            await page.setViewportSize({ width: w, height: hgt });
            const group = files();
            group[2].persons = ['P0001', 'P0002', 'P0003', 'P0004'];
            await setup(page, { lang, dark, files: group });
            mkdirSync(dir!, { recursive: true });
            const shot = async (what: string) => {
                const over = await page.evaluate(() => {
                    const box = document.querySelector<HTMLElement>('.mdlg--who')!;
                    const r = box.getBoundingClientRect();
                    const out: string[] = [];
                    if (r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) out.push('box past the edge');
                    for (const el of [box, ...box.querySelectorAll<HTMLElement>('.mdlg-body, .who-grid, .who-right, .who-list, .who-acts, .mdlg-pick, .mdlg-foot, .mdlg-btn')]) {
                        if (el.scrollWidth > el.clientWidth + 1) out.push(`overflows: ${el.className}`);
                    }
                    const acts = box.querySelector('.who-acts')?.getBoundingClientRect(), foot = box.querySelector('.mdlg-foot')!.getBoundingClientRect();
                    if (acts && acts.bottom > foot.top + 0.5) out.push('actions under the foot');
                    return out;
                });
                await page.screenshot({ path: join(dir!, `who-${lang}-${w}-${dark ? 'dark' : 'light'}-${what}.png`) });
                expect(over, what).toEqual([]);
            };
            if (w > 640) { await win(page).screenshot({ path: join(dir!, `who-${lang}-${w}-${dark ? 'dark' : 'light'}-0-window.png`) }); }
            await page.evaluate(() => {
                type Ui = { materialsContext(): { treeId: string }; materialSortItemMap(t: string): Map<string, unknown>; openPhotoWho(i: unknown[], o: object): void };
                const ui = window.Strom.UI as unknown as Ui;
                ui.openPhotoWho([...ui.materialSortItemMap(ui.materialsContext().treeId).values()], { name: 'Krabice od babičky' });
            });
            await expect(who(page).locator('.who-head img')).toBeVisible();
            await shot('1-nobody');
            await search(page).fill('Boh');
            await expect(list(page).locator('.nm', { hasText: LONG })).toBeVisible();
            await shot('2-search');
            await search(page).press('Enter');
            await who(page).locator('.who-skip-photo').click();
            await expect(who(page).locator('.who-head img')).toBeVisible();
            await shot('3-group');
            await who(page).locator('.who-done').click();
            await shot('4-end');
        });
    }
});
