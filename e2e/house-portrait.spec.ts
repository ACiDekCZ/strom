import { test, expect, Page } from '@playwright/test';
import { seedSetting } from './helpers.js';
import {
    fakeBridge, fakeHousePictureFile, fakeHousePictureRoutes, fakeMaterial, moveHead, openResearch, poll, researchGed, BRIDGE, UUID,
    type FakeBridge, type FakeHousePictures, type FakeHousePicturesHouse,
} from './research-bridge.js';

/**
 * The house's portrait (spec 145 T14 §1–§6, §9): "Add house portrait…" in the house page's header opens the
 * house's picker (its groups; a popover at 1440, a bottom sheet at 390), a tile the editor of the house (a square,
 * the Houses list's row as its preview, the switch "Also to the research" only for a photo of one's own with a
 * research), Done writes the portrait (toast with Undo), ⋯ Remove takes it away; the portrait's zoom with
 * Portrait | Whole picture and its source; the automatic portrait from the research's stored picture; Take over
 * the house picture (only with `house.takePicture`), its queued task; a phone without horizontal scroll.
 * A fake bridge with invented data: the Fíšek family of Bělokamen čp. 16.
 */

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const KEY = 'belokamen|16';
const SHA = 'c3'.repeat(32);
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
/** Without `house.picture`: no automatic portrait (the header's offer stays). */
const BASE_FEATURES = ['house', 'house.material', 'house.look', 'material.list', 'material.thumb', 'material.assign'];
const SOURCE_URL = 'https://commons.wikimedia.org/wiki/File:Fiskovi_cp16.jpg';

const storedImage = (): Record<string, unknown> => ({
    url: SOURCE_URL, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', file: 'I0007', sha: SHA, mime: 'image/jpeg', house: true,
    at: '2027-03-02T10:00:00Z', taken: true,
});
const addressImage = (): Record<string, unknown> => ({ url: SOURCE_URL, license: 'CC BY-SA 4.0', credit: 'Archiv Brodek', house: true });

function house(images: Record<string, unknown>[]): FakeHousePicturesHouse {
    return {
        row: {
            id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16', persons: 2,
            years: { from: 1820, to: 1880 }, state: 'done', at: '2027-03-01T09:00:00Z',
            summary: { events: 0, holders: 0, residents: 0, unknown: 0, materials: 0, passed: 0 },
        },
        images,
    };
}

interface Setup {
    bridge: FakeBridge;
    houses: FakeHousePictures;
}

async function setup(page: Page, opts: { images?: Record<string, unknown>[]; features?: string[]; picture?: boolean; ged?: string } = {}): Promise<Setup> {
    // Not at midnight UTC: the toasts' dates stay on their day.
    await page.clock.setFixedTime(new Date('2027-03-20T10:30:00Z'));
    const h = house(opts.images ?? [storedImage()]);
    const file = fakeHousePictureFile(h);
    const material = fakeMaterial({ files: file ? [file] : [], batches: [], people: {} });
    const bridge = await fakeBridge(page, {
        accepts: MEDIA_ACCEPTS, features: opts.features ?? BASE_FEATURES, links: LINKS, material, treeGed: opts.ged ?? researchGed(),
        statusExtra: { houses: { on: false, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    const houses = await fakeHousePictureRoutes(page, { houses: [h], picture: opts.picture ?? false });
    await openResearch(page, { media: true, ...(opts.ged ? { ged: opts.ged } : {}) });
    await page.evaluate(({ uuid, base, accepts }) => {
        localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
    }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') {
                dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820',
                    deathPlace: 'Bělokamen', deathAddress: 'čp. 16', deathDate: '1880' } as never);
            }
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
    });
    await poll(page);
    return { bridge, houses };
}

const win = (page: Page) => page.locator('#house-page-modal');
const hero = (page: Page) => win(page).locator('#hp-sec-facts');
const popover = (page: Page) => page.locator('#portrait-pick');
const sheet = (page: Page) => page.locator('.portrait-pick-sheet');
const editor = (page: Page) => page.locator('.pe-overlay');
/** A toast or the undo pill with this text. */
const toast = (page: Page, text: string) => page.locator('.toast, .undo-toast').filter({ hasText: text });
const portraitOf = (page: Page) => page.evaluate(k => {
    const u = window.Strom.DataManager.getData().houses?.[k] as { portrait?: string; portraitSource?: Record<string, unknown>; portraitOff?: true } | undefined;
    return { portrait: u?.portrait ?? null, source: u?.portraitSource ?? null, off: u?.portraitOff ?? false };
}, KEY);

async function openPage(page: Page): Promise<void> {
    await page.evaluate(k => window.Strom.UI.openHousePage(k), KEY);
    await expect(win(page).locator('#hp-title')).toHaveText('Bělokamen čp.\u00a016');
}

/** A picture of a house (480 × 320) drawn in the page, for the file chooser. */
const ownPhoto = (page: Page) => page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 480;
    c.height = 320;
    const g = c.getContext('2d')!;
    g.fillStyle = '#b9a27a';
    g.fillRect(0, 0, 480, 320);
    g.fillStyle = '#6b4f2a';
    g.fillRect(140, 120, 200, 160);
    return c.toDataURL('image/png').split(',')[1]!;
});

test.describe('The house portrait with a mouse (1440)', () => {
    test.use({ viewport: DESKTOP });

    test('Add house portrait…: the picker\'s groups, the editor of the house, Done with Undo, ⋯ Remove', async ({ page }) => {
        await setup(page);
        await openPage(page);
        // State 2: the little house and the link, both open the picker.
        const col = hero(page).locator('.pp-portrait-col--pick');
        await expect(col).toBeVisible();
        await expect(col.locator('.hp-portrait-add svg')).toBeVisible();
        await expect(col.locator('.pp-portrait-link')).toHaveText('Add house portrait…');
        await col.locator('.pp-portrait-link').click();
        await expect(popover(page)).toBeVisible();
        await expect(popover(page).locator('.portrait-pick-title')).toHaveText('House portrait');
        await expect(popover(page).locator('.portrait-pick-group')).toHaveText(['Pictures of the house from the research']);
        await expect(popover(page).locator('.portrait-pick-tile')).toHaveCount(1);
        await popover(page).locator('.portrait-pick-tile').click();
        // The editor of a house: a square, the Houses list's row and the two squares as its preview; a research
        // picture without the switch "Also to the research".
        await expect(editor(page)).toBeVisible();
        await expect(editor(page)).toHaveClass(/pe-house/);
        await expect(editor(page).locator('.pe-house-row')).toBeVisible();
        await expect(editor(page).locator('.pe-sq64')).toBeVisible();
        await expect(editor(page).locator('.pe-sq48')).toBeVisible();
        await expect(editor(page).locator('.pe-osw')).toHaveCount(0);
        const frame = await editor(page).locator('.pe-shape').boundingBox();
        expect(frame).not.toBeNull();
        expect(Math.abs(frame!.width - frame!.height)).toBeLessThan(2);
        await editor(page).getByRole('button', { name: 'Done' }).click();
        await expect(editor(page)).toHaveCount(0);
        await expect(toast(page, 'House portrait saved.')).toBeVisible();
        const saved = await portraitOf(page);
        expect(saved.portrait).toMatch(/^data:image\/jpeg|\u0000sm:p:/);
        expect(saved.source).toMatchObject({ by: 'user', from: { kind: 'research', sha: SHA }, credit: 'Archiv Brodek', license: 'CC BY-SA 4.0' });
        // State 1: the portrait with its zoom and the line of its source.
        await expect(hero(page).locator('[data-pp-zoom]')).toBeVisible();
        await expect(hero(page).locator('.hp-portrait-by')).toContainText('Archiv Brodek · CC BY-SA 4.0');
        await expect(hero(page).locator('.hp-portrait-by a')).toHaveText('Source: commons.wikimedia.org ↗');
        await expect(hero(page).locator('.hp-portrait-by a')).toHaveAttribute('target', '_blank');
        // Undo: back to the offer.
        await toast(page, 'House portrait saved.').getByRole('button', { name: 'Undo' }).click();
        await expect(hero(page).locator('.pp-portrait-col--pick')).toBeVisible();
        expect((await portraitOf(page)).portrait).toBeNull();
        // Again, then ⋯ Remove portrait.
        await hero(page).locator('.hp-portrait-add').click();
        await popover(page).locator('.portrait-pick-tile').click();
        await editor(page).getByRole('button', { name: 'Done' }).click();
        await expect(hero(page).locator('[data-pp-zoom]')).toBeVisible();
        // The page may still redraw once after the write (its picture stored in the tree's pool): ⋯ opened on the still page.
        const menu = win(page).locator('.pp-menu');
        await expect(async () => {
            if (!await menu.isVisible()) await win(page).locator('.pp-more').click();
            await expect(menu.locator('[data-hp-menu^="portrait-"]')).toHaveText(['Change house portrait…', 'Edit portrait crop', 'Remove portrait']);
            await menu.locator('[data-hp-menu="portrait-remove"]').click({ timeout: 2000 });
        }).toPass({ timeout: 15_000 });
        await expect(toast(page, 'House portrait removed.')).toBeVisible();
        await expect(hero(page).locator('[data-pp-zoom]')).toHaveCount(0);
        expect((await portraitOf(page)).portrait).toBeNull();
    });

    test('a photo of one\'s own: the editor offers "Also to the research as house material"', async ({ page }) => {
        await setup(page);
        await openPage(page);
        await hero(page).locator('.hp-portrait-add').click();
        const chooser = page.waitForEvent('filechooser');
        await popover(page).locator('.portrait-pick-file').click();
        await (await chooser).setFiles({ name: 'dum.png', mimeType: 'image/png', buffer: Buffer.from(await ownPhoto(page), 'base64') });
        await expect(editor(page)).toBeVisible();
        await expect(editor(page).locator('.pe-osw')).toBeVisible();
        await expect(editor(page).locator('.pe-osw')).toContainText('Also to the research as house material');
        await editor(page).getByRole('button', { name: 'Done' }).click();
        await expect(toast(page, 'House portrait saved.')).toBeVisible();
        expect((await portraitOf(page)).source).toMatchObject({ by: 'user', from: { kind: 'own' } });
        // A photo of one's own: no line of the source.
        await expect(hero(page).locator('[data-pp-zoom]')).toBeVisible();
        await expect(hero(page).locator('.hp-portrait-by')).toHaveCount(0);
    });

    test('the automatic portrait from the stored picture: titled, its zoom with Portrait | Whole picture and the source', async ({ page }) => {
        const { bridge } = await setup(page, { features: [...BASE_FEATURES, 'house.picture'], picture: true });
        await openPage(page);
        // Cut in the background from the stored picture itself (spec 145 T30: up to 1200 px), not its preview of 512 px
        // (that one the building's section asks for); the fake research's file is 320 × 240, so 256 px.
        await expect.poll(async () => (await portraitOf(page)).source?.by ?? null).toBe('auto');
        expect(bridge.seen).toContain(`GET /media/${SHA}`);
        expect(await page.evaluate(async (k) => {
            const S = window.Strom;
            const h = (await S.Images.expandedData({ houses: S.DataManager.getData().houses })).houses as Record<string, { portrait: string }>;
            const bmp = await createImageBitmap(await (await fetch(h[k].portrait)).blob());
            return [bmp.width, bmp.height];
        }, KEY)).toEqual([256, 256]);
        expect((await portraitOf(page)).source).toMatchObject({ from: { kind: 'research', file: 'I0007', sha: SHA }, credit: 'Archiv Brodek',
            license: 'CC BY-SA 4.0', source: SOURCE_URL });
        const zoom = hero(page).locator('[data-pp-zoom]');
        await expect(zoom).toHaveAttribute('title', 'Cut automatically from the picture of the house in the research.');
        await zoom.click();
        const ov = page.locator('#attachment-overlay');
        await expect(ov).toBeVisible();
        await expect(ov.locator('.image-viewer-whole-btn')).toHaveText(['Portrait', 'Whole picture']);
        const credit = ov.locator('#image-viewer-note.iv-credit');
        await expect(credit).toBeVisible();
        await expect(credit).toHaveText('Archiv Brodek · CC BY-SA 4.0 · Source: commons.wikimedia.org ↗');
        await expect(credit.locator('a')).toHaveAttribute('rel', 'noopener noreferrer');
        await page.keyboard.press('Escape');
        await expect(ov).toBeHidden();
        await expect(page.locator('#image-viewer-note')).toBeHidden();
        await expect(zoom).toBeFocused();
        // The building draws the stored picture once, from its preview.
        const look = win(page).locator('#hp-sec-look');
        await expect(look.locator('.hp-fig--stored img')).toHaveCount(1);
        await expect(look.getByText('Source: commons.wikimedia.org ↗')).toHaveCount(1);
    });

    test('an automatic portrait that comes while "Load the research version?" stands is there after the load too', async ({ page }) => {
        // The research knows the house's events: the tree stays its version, the load asks only the plain question.
        const at16 = (tag: string, year: number): string[] => [`1 ${tag}`, `2 DATE ${year}`, '2 PLAC Bělokamen', '2 ADDR čp. 16'];
        const ged = researchGed()
            .replace('1 REFN P0001', ['1 REFN P0001', ...at16('BIRT', 1820), ...at16('DEAT', 1880)].join('\n'))
            .replace('1 REFN P0003', ['1 REFN P0003', ...at16('BIRT', 1850)].join('\n'));
        const { bridge, houses } = await setup(page, { features: [...BASE_FEATURES, 'house.picture'], ged });
        expect((await portraitOf(page)).portrait).toBeNull();
        bridge.treeGed = bridge.treeGed.replace('1 NAME Jan /Fíšek/', '1 NAME Jan Karel /Fíšek/');
        moveHead(bridge);
        await page.evaluate(() => { void (window.Strom.UI as unknown as { researchLoadNewer(): Promise<void> }).researchLoadNewer(); });
        const load = page.locator('#research-load-ok');
        await expect(load).toBeVisible();
        // The research took the picture over just now: the app cuts the portrait behind the question.
        houses.picture = true;
        houses.rev = 'r2';
        await page.evaluate(() => { void (window.Strom.UI as unknown as { loadHouseStates(rev?: string): Promise<void> }).loadHouseStates('r2'); });
        await expect.poll(async () => (await portraitOf(page)).source?.by ?? null).toBe('auto');
        await load.click();
        await expect.poll(() => page.evaluate(() => Object.values(window.Strom.DataManager.getData().persons).some(p => p.firstName === 'Jan Karel'))).toBe(true);
        await expect(load).toHaveCount(0);
        expect((await portraitOf(page)).source).toMatchObject({ by: 'auto', from: { kind: 'research', sha: SHA } });
    });

    test('Take over the house picture: only with house.takePicture, its AI mark, the queued task after it', async ({ page }) => {
        const { houses } = await setup(page, { images: [addressImage()], features: [...BASE_FEATURES, 'house.picture', 'house.takePicture'], picture: true });
        await openPage(page);
        const look = win(page).locator('#hp-sec-look');
        const take = look.locator('[data-hp-act="take-picture"]');
        await expect(take).toBeVisible();
        await expect(take).toContainText('Take over the house picture');
        await expect(take.locator('.research-ai-badge')).toHaveCount(1);
        await expect(take.locator('.research-open-mark')).toHaveCount(0);
        // ⋯ offers it too.
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu [data-hp-menu="take-picture"]')).toBeVisible();
        await page.keyboard.press('Escape');
        await take.click();
        await expect.poll(() => houses.asks.length).toBe(1);
        await expect(toast(page, 'Taking over the house picture is in the queue.')).toBeVisible();
        await expect(look.locator('.hp-look-take')).toHaveText('Picture takeover queued.');
        await expect(look.locator('[data-hp-act="take-picture"]')).toHaveCount(0);
    });

    test('without house.takePicture: no take-over button', async ({ page }) => {
        await setup(page, { images: [addressImage()], features: [...BASE_FEATURES, 'house.picture'], picture: true });
        await openPage(page);
        await expect(win(page).locator('#hp-sec-look')).toBeVisible();
        await expect(win(page).locator('[data-hp-act="take-picture"]')).toHaveCount(0);
        await win(page).locator('.pp-more').click();
        await expect(win(page).locator('.pp-menu [data-hp-menu="take-picture"]')).toHaveCount(0);
    });
});

test.describe('The house portrait on a phone (390)', () => {
    test.use({ viewport: PHONE });

    test('the picker is a bottom sheet with its groups; the page has no horizontal scroll', async ({ page }) => {
        await setup(page);
        await openPage(page);
        const noScroll = () => win(page).evaluate(el => {
            const all = [el, ...el.querySelectorAll<HTMLElement>('.pp-body, .pp-sec, .hp-hero')];
            return all.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.className);
        });
        expect(await noScroll()).toEqual([]);
        await hero(page).locator('.pp-portrait-link').click();
        await expect(sheet(page)).toBeVisible();
        await expect(sheet(page).locator('.portrait-pick-group')).toHaveText(['Pictures of the house from the research']);
        await sheet(page).locator('.portrait-pick-tile').click();
        await expect(editor(page)).toBeVisible();
        await editor(page).getByRole('button', { name: 'Done' }).click();
        await expect(toast(page, 'House portrait saved.')).toBeVisible();
        await expect(hero(page).locator('[data-pp-zoom]')).toBeVisible();
        expect(await noScroll()).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
});

test.describe('the house\'s portrait in the saved page (spec 145 T14 §8, D6)', () => {
    test.use({ viewport: DESKTOP });

    /** Save HTML with "Web photos in outputs" as asked; the file's text. */
    async function save(page: Page, webPhotos: boolean): Promise<string> {
        await win(page).locator('.pp-save').click();
        const dlg = page.locator('#house-save-modal');
        const sw = dlg.locator('[data-osw="house-photos"]');
        if ((await sw.getAttribute('aria-checked') === 'true') !== webPhotos) await sw.click();
        const [download] = await Promise.all([page.waitForEvent('download'), dlg.locator('.house-save-go').click()]);
        await expect(dlg).toHaveCount(0);
        const chunks: Buffer[] = [];
        for await (const c of (await download.createReadStream())) chunks.push(c as Buffer);
        return Buffer.concat(chunks).toString('utf8');
    }
    const between = (html: string, from: string, to: string) => {
        const at = html.indexOf(from);
        return at < 0 ? '' : html.slice(at, html.indexOf(to, at));
    };
    /** The natural size of a picture's data URL. */
    const sizeOf = (page: Page, src: string) => page.evaluate(async (s) => {
        const img = new Image();
        img.src = s;
        await img.decode();
        return [img.naturalWidth, img.naturalHeight];
    }, src);

    test('the portrait whole with its light box; the stored picture put in from the file (not its preview); "Web photos" off: its caption with the link', async ({ page }) => {
        await setup(page, { features: [...BASE_FEATURES, 'house.picture'], picture: true });
        await openPage(page);
        await expect.poll(async () => (await portraitOf(page)).source?.by ?? null).toBe('auto');
        const html = await save(page, true);
        // The portrait as a picture in the file, never a reference to the app's store.
        expect(html).toContain('<a class="pp-portrait" href="#obr-hp"');
        expect(html).not.toContain('\u0000sm:');
        expect(html).not.toContain('data-pool-ref');
        expect(html).toMatch(/<img class="pp-photo" src="data:image\/[a-z]+;base64,/);
        expect(html).toContain('id="obr-hp"');
        // The research's stored picture from its file (320 × 240 in the fake research; its preview would be 64 × 48).
        const look = between(html, 'id="hp-sec-look"', '</section>');
        const src = /<figure class="hp-fig hp-fig--stored"><img class="hp-img" src="(data:image\/[a-z]+;base64,[^"]+)"/.exec(look)?.[1];
        expect(src).toBeTruthy();
        expect(await sizeOf(page, src!)).toEqual([320, 240]);
        expect(look).toContain('Source: commons.wikimedia.org ↗');
        // The switch off: the stored picture's caption with its link alone; the portrait stays.
        const off = await save(page, false);
        const lookOff = between(off, 'id="hp-sec-look"', '</section>');
        expect(lookOff).toMatch(/<figure class="hp-fig hp-fig--stored"><figcaption>Archiv Brodek · CC BY-SA 4\.0 · <a href="https:\/\/commons\.wikimedia\.org/);
        expect(lookOff).not.toContain('<img');
        expect(off).toContain('<a class="pp-portrait" href="#obr-hp"');
    });
});

/** The number in the editor's row of the Houses list is never cut inside ("čp. 1 / 09"), beside a long line of surnames. */
for (const width of [390, 1024, 1440]) {
    for (const dark of [false, true]) {
        test(`German, ${width}${dark ? ', dark' : ''}: the house number of the editor's list row stays whole`, async ({ page }, info) => {
            await page.setViewportSize({ width, height: 844 });
            if (dark) await page.emulateMedia({ colorScheme: 'dark' });
            await seedSetting(page, 'language', 'de');
            await setup(page);
            await openPage(page);
            await hero(page).locator('.hp-portrait-add').click();
            await popover(page).or(sheet(page)).locator('.portrait-pick-tile').click();
            const row = editor(page).locator('.pe-house-row');
            await expect(row).toBeVisible();
            for (const number of ['čp. 109', 'Nr. 1234/56a', 'Nr. 109 Oberkokrhatschau am Walde']) {
                const r = await row.evaluate((el, text) => {
                    const b = el.querySelector<HTMLElement>('.pe-house-n')!;
                    b.textContent = text;
                    el.querySelector('.seq')!.textContent = 'Fíšek → Svobodová → Kokrháčovský → Novopacký → Dolnobřežanský';
                    // The lines each word with a number stands on: one each (a word longer than the number's room may break).
                    const node = b.firstChild!;
                    const lines = [...text.matchAll(/\S*\d\S*/g)].map(m => {
                        const range = document.createRange();
                        range.setStart(node, m.index!);
                        range.setEnd(node, m.index! + m[0].length);
                        return new Set([...range.getClientRects()].map(x => Math.round(x.top))).size;
                    });
                    const all = document.createRange();
                    all.selectNodeContents(b);
                    const main = el.querySelector('.house-main')!.getBoundingClientRect();
                    return { lines, rows: new Set([...all.getClientRects()].map(x => Math.round(x.top))).size,
                        spill: el.scrollWidth - el.clientWidth, gap: main.left - b.getBoundingClientRect().right };
                }, number);
                expect(r.lines.every(n => n === 1), number).toBe(true);
                if (number.length < 15) expect(r.rows, number).toBe(1);
                expect(r.spill, number).toBeLessThanOrEqual(0);
                expect(r.gap, number).toBeGreaterThanOrEqual(0);
                if (number === 'čp. 109') await editor(page).screenshot({ path: info.outputPath(`house-row-de-${width}${dark ? '-dark' : ''}.png`) });
            }
        });
    }
}
