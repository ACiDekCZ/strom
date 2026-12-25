/**
 * A photo in the slideshow (spec 056 §7, §9): who is who, the names of a
 * crowd row by row, the slow zoom, the card with the year, a photo that does
 * not come and a file that is no picture. Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers';
import { photoTimes, SLIDESHOW_TEMPO } from '../src/slideshow-tempo';
import { houseIdOf } from '../src/houses';

const NOW = new Date('2026-11-16T10:30:00Z');
const T = SLIDESHOW_TEMPO;

const PEOPLE: Record<string, SeedPerson> = {
    c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1862', deathDate: '1931' },
    y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1868', deathDate: '1940' },
    q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['c', 'y'], birthDate: '1990' },
    t: { firstName: 'Tamsel', lastName: 'Varnholm', parents: ['c', 'y'], birthDate: '1895', deathDate: '1960' },
};

interface Face { who: string; x: number; y: number; w?: number; h?: number; state?: string }
interface Photo { id: string; w?: number; h?: number; title?: string; date?: string; faces?: Face[]; people?: string[]; broken?: boolean; pdf?: boolean; light?: boolean }

const FACES: Face[] = [{ who: 'c', x: 0.2, y: 0.25 }, { who: 'y', x: 0.45, y: 0.22 }, { who: 'q', x: 0.7, y: 0.26 }];

async function setUp(page: Page, photos: Photo[], people = PEOPLE): Promise<void> {
    await openApp(page);
    await seedTree(page, people, 'Varnholm', 'c');
    await page.evaluate(photos => {
        const draw = (p: Photo): string => {
            const c = document.createElement('canvas');
            [c.width, c.height] = [p.w ?? 1500, p.h ?? 1000];
            const x = c.getContext('2d')!;
            x.fillStyle = p.light ? '#ffffff' : '#a8946c';
            x.fillRect(0, 0, c.width, c.height);
            for (const f of p.faces ?? []) {
                x.fillStyle = '#e2cda3';
                x.beginPath();
                x.ellipse((f.x + (f.w ?? 0.08) / 2) * c.width, (f.y + (f.h ?? 0.14) / 2) * c.height, (f.w ?? 0.08) * c.width / 2, (f.h ?? 0.14) * c.height / 2, 0, 0, 7);
                x.fill();
                x.fillStyle = '#4b3a2c';
                x.fillRect((f.x - 0.03) * c.width, (f.y + (f.h ?? 0.14) + 0.03) * c.height, 0.14 * c.width, c.height);
            }
            return c.toDataURL('image/jpeg', 0.85);
        };
        const data = window.Strom.DataManager.getData() as unknown as { media?: Record<string, unknown> };
        data.media = Object.fromEntries(photos.map(p => [p.id, {
            id: p.id, name: `IMG_${p.id}.jpg`, mimeType: p.pdf ? 'application/pdf' : 'image/jpeg',
            dataUrl: p.pdf ? 'data:application/pdf;base64,JVBERi0=' : p.broken ? 'data:image/jpeg;base64,/9j/AAAA' : draw(p),
            sizeBytes: 1000, kind: 'photo', ...(p.title ? { title: p.title } : {}), ...(p.date ? { date: p.date } : {}),
            places: (p.people ?? []).map(personId => ({ personId })),
            regions: (p.faces ?? []).map((f, i) => ({
                id: `${p.id}r${i}`, kind: 'person', personId: f.who, x: f.x, y: f.y, w: f.w ?? 0.08, h: f.h ?? 0.14, state: f.state ?? 'confirmed',
            })),
        }]));
    }, photos);
}

interface Choices { advance?: 'auto' | 'click'; living?: string; intro?: boolean; pace?: string; details?: string[]; byDate?: boolean }

async function show(page: Page, ids: string[], { byDate, ...prefs }: Choices = {}): Promise<void> {
    await page.evaluate(({ ids, byDate, prefs }) => window.Strom.UI.startSlideshow({
        source: { kind: 'photos', scope: 'given', title: 'The old album', ids, byDate }, items: ids.map(id => ({ id })),
        prefs: { advance: 'auto', pace: 'medium', living: 'full', intro: false, details: ['date', 'faceNames', 'house', 'yearCards'], ...prefs },
    } as never), { ids, byDate, prefs });
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
}

const SLIDE = '.sst-slide:not(.is-out)';
const title = (page: Page) => page.locator(`${SLIDE} .sst-photo-title`);
const names = (page: Page) => page.locator(`${SLIDE} .sst-face-name.is-in`);
const position = (page: Page) => page.locator('.sst-position');
/** The slide has come in whole (the clock of the page is held). */
const pass = async (page: Page, ms: number): Promise<void> => { await page.clock.runFor(ms); };

/** What of a photo's stop runs over the screen, the picture or another name. */
const outside = (page: Page) => page.evaluate(() => {
    const out: string[] = [];
    const slide = document.querySelector('.sst-slide:not(.is-out)')!;
    const box = (e: Element) => e.getBoundingClientRect();
    const picture = box(slide.querySelector('.sst-picture')!);
    const bar = document.querySelector('.sst-progress')!;
    const line = bar.children.length ? box(bar).top : innerHeight;
    for (const e of slide.querySelectorAll('.sst-picture, .sst-caption > *')) {
        const r = box(e);
        if (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > line + 0.5) out.push(`${e.className} off the screen`);
        if (e.className !== 'sst-picture' && r.top < picture.bottom) out.push(`${e.className} over the picture`);
    }
    const labels = [...slide.querySelectorAll('.sst-face-name.is-in')].map(e => ({ t: e.textContent, r: box(e) }));
    labels.forEach(({ t, r }, i) => {
        if (r.left < picture.left - 1 || r.right > picture.right + 1 || r.top < picture.top - 1 || r.bottom > picture.bottom + 1) out.push(`${t} off the picture`);
        for (const { t: u, r: q } of labels.slice(i + 1)) {
            if (r.right > q.left && q.right > r.left && r.bottom > q.top && q.bottom > r.top) out.push(`${t} over ${u}`);
        }
    });
    return out;
});

test.describe('a photo in the show', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('stands whole with its title and date, the names come after three seconds, a guess of the agent never', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.clock.install({ time: NOW });
        await setUp(page, [{ id: 'a', title: 'The wedding at the mill', date: '1912', faces: [...FACES, { who: 't', x: 0.05, y: 0.6, state: 'proposal' }] }, { id: 'b' }]);
        await show(page, ['a', 'b']);
        await expect(title(page)).toHaveText('The wedding at the mill');
        await expect(page.locator(`${SLIDE} .sst-photo-date`)).toHaveText('1912');
        await expect(names(page)).toHaveCount(0);
        await pass(page, T.faceNamesAtMs + 50);
        await expect(names(page)).toHaveText(['Corvin Varnholm', 'Yselda Fennick', 'Quillon Varnholm']);
        expect(await outside(page)).toEqual([]);
        await pass(page, T.photoMs.medium);
        // The next one has nothing to say: no name of the file, no empty line.
        await expect(title(page)).toHaveCount(0);
        await expect(page.locator(`${SLIDE} .sst-picture img`)).toBeVisible();
        await expect(page.locator(`${SLIDE} .sst-region`)).toHaveText('');
        await expect(position(page)).toHaveText('2 of 2');
    });

    for (const [living, said, under] of [
        ['full', ['Corvin, about 50', 'Yselda, about 44', 'Quillon'], 'In the photo: Quillon Varnholm and Tamsel Varnholm'],
        ['nameAndPhoto', ['Corvin, about 50', 'Yselda, about 44', 'Quillon'], 'In the photo: Quillon Varnholm and Tamsel Varnholm'],
        ['omit', ['Corvin, about 50', 'Yselda, about 44'], 'In the photo: Tamsel Varnholm'],
    ] as const) {
        test(`the living and the dead on a photo, the choice "${living}"`, async ({ page }) => {
            await page.clock.setFixedTime(NOW);
            await setUp(page, [{ id: 'a', title: 'Harvest', date: '1912', faces: FACES }, { id: 'b', title: 'At the pond', people: ['q', 't'] }]);
            await show(page, ['a', 'b'], { advance: 'click', living, details: ['date', 'faceNames', 'ages'] });
            await expect(names(page)).toHaveText([...said]);
            await page.keyboard.press('ArrowRight');
            await expect(title(page)).toHaveText('At the pond');
            await expect(page.locator(`${SLIDE} .sst-under`)).toHaveText(under);
        });
    }

    test('a crowd is named by given names, row by row; on click and in a pause all at once', async ({ page }) => {
        const crowd = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`p${i}`, {
            firstName: `Orla${String.fromCharCode(97 + i)}`, lastName: 'Varnholm', birthDate: '1870', deathDate: '1940',
        } as SeedPerson]));
        const faces = Array.from({ length: 14 }, (_, i) => ({ who: `p${i}`, x: 0.03 + (i % 7) * 0.137, y: i < 7 ? 0.15 : 0.5 }));
        await page.clock.install({ time: NOW });
        await setUp(page, [{ id: 'a', title: 'The whole village', faces }, { id: 'b' }], { ...PEOPLE, ...crowd });
        await show(page, ['a', 'b']);
        await expect(title(page)).toBeVisible();
        const times = photoTimes({ kind: 'photo', faces: faces.map(f => ({ ...f, w: 0.08, h: 0.14 })) }, 'medium');
        expect(times.names).toHaveLength(2);
        await pass(page, times.names[0] + 50);
        await expect(names(page)).toHaveText(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(x => `Orla${x}`));
        await pass(page, times.names[1] - times.names[0]);
        await expect(names(page)).toHaveText(['h', 'i', 'j', 'k', 'l', 'm', 'n'].map(x => `Orla${x}`));
        await page.keyboard.press(' ');
        await expect(names(page)).toHaveCount(14);
        expect(await outside(page)).toEqual([]);
        // Paused nothing goes on; let go, the photo has its whole time again.
        await pass(page, 20000);
        await expect(title(page)).toBeVisible();
        await page.keyboard.press(' ');
        await expect(names(page)).toHaveCount(0);
        await page.keyboard.press('Escape');
        await show(page, ['a', 'b'], { advance: 'click' });
        await expect(names(page)).toHaveCount(14);
    });

    test('cards with the year stand between photos of different years, forward and back; the count is of photos', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await setUp(page, [{ id: 'a', title: 'A', date: '1912' }, { id: 'b', title: 'B', date: '1912' }, { id: 'c', title: 'C', date: '~1920' }]);
        await show(page, ['a', 'b', 'c'], { byDate: true });
        const year = page.locator(`${SLIDE} .sst-year`);
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('B');
        await pass(page, T.fadeInMs + T.photoMs.medium + 50);
        await expect(year).toHaveText('about 1920');
        await expect(position(page)).toHaveText('2 of 3');
        await expect(page.locator('.sst-progress i.is-done')).toHaveCount(2);
        await pass(page, T.fadeInMs + T.yearCardMs + 50);
        await expect(title(page)).toHaveText('C');
        await expect(position(page)).toHaveText('3 of 3');
        await page.keyboard.press('ArrowLeft');
        await expect(year).toBeVisible();
        await page.keyboard.press('ArrowLeft');
        await expect(title(page)).toHaveText('B');
        await page.keyboard.press('Escape');
        // Not by date: no cards. On click a card waits.
        await show(page, ['a', 'c'], { advance: 'click' });
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('C');
        await page.keyboard.press('Escape');
        await show(page, ['a', 'c'], { advance: 'click', byDate: true });
        await page.keyboard.press('ArrowRight');
        await expect(year).toBeVisible();
        await pass(page, 20000);
        await expect(year).toBeVisible();
    });

    test('a photo that cannot be read and a PDF are passed over both ways; the end tells how many did not load', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await setUp(page, [{ id: 'a', title: 'A' }, { id: 'x', title: 'X', broken: true }, { id: 'p', title: 'P', pdf: true }, { id: 'b', title: 'B' }]);
        await show(page, ['a', 'x', 'p', 'b'], { advance: 'click' });
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('B');
        await page.keyboard.press('ArrowLeft');
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('ArrowRight');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-failed')).toHaveText('1 photo did not load');
        await page.keyboard.press('Escape');
        // Going back to a first photo that does not come ends on the nearest one that does.
        await show(page, ['x', 'a'], { advance: 'click' });
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('Escape');
        await show(page, ['x'], {});
        await expect(page.locator('.sst-failed')).toHaveText('1 photo did not load');
    });

    test('a photo on its way: the one before stands, then dots, after ten seconds the show goes on; one that comes is shown', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await setUp(page, [{ id: 'a', title: 'A' }, { id: 's', title: 'S' }, { id: 'b', title: 'B' }]);
        // Reading of the middle one never ends until it is let go.
        await page.evaluate(() => {
            const w = window as unknown as { __slow: string; __go?: () => void; __hold: boolean };
            const media = (window.Strom.DataManager.getData() as unknown as { media: Record<string, { dataUrl: string }> }).media;
            media.s.dataUrl = media.s.dataUrl.replace('data:image/jpeg', 'data:image/jpeg;slow=1');
            w.__hold = true;
            const decode = HTMLImageElement.prototype.decode;
            HTMLImageElement.prototype.decode = function () {
                return this.src.includes('slow=1') && w.__hold ? new Promise<void>(go => { w.__go = go; }) : decode.call(this);
            };
        });
        await show(page, ['a', 's', 'b'], { advance: 'click' });
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('ArrowRight');
        await pass(page, 1500);
        await expect(title(page)).toHaveText('A');
        await pass(page, 700);
        await expect(page.locator(`${SLIDE} .sst-dots i`)).toHaveCount(3);
        await pass(page, 8000);
        await expect(title(page)).toHaveText('B');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-failed')).toHaveText('1 photo did not load');
        await page.locator('.sst-again').click();
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('ArrowRight');
        await pass(page, 2500);
        await expect(page.locator(`${SLIDE} .sst-dots`)).toHaveCount(1);
        await page.evaluate(() => (window as unknown as { __go: () => void }).__go());
        await expect(title(page)).toHaveText('S');
        await pass(page, 15000);
        await expect(title(page)).toHaveText('S');
    });

    test('the picture goes slowly to the faces and back, the names keep their size; a pause shows it whole', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        await page.clock.install({ time: NOW });
        await setUp(page, [{ id: 'a', title: 'A', w: 1600, h: 1100, faces: FACES.slice(0, 2) }, { id: 'b' }]);
        await show(page, ['a', 'b'], { details: ['faceNames', 'faceZoom'] });
        await expect(title(page)).toBeVisible();
        const boxes = FACES.slice(0, 2).map(f => ({ ...f, w: 0.08, h: 0.14 }));
        const times = photoTimes({ kind: 'photo', faces: boxes, zooms: boxes }, 'medium');
        const scale = () => page.locator(`${SLIDE} .sst-move`).evaluate(e => Number((e as HTMLElement).style.getPropertyValue('--zoom')));
        expect(await scale()).toBe(1);
        await pass(page, times.zooms[0] + 50);
        expect(await scale()).toBeGreaterThan(1.12);
        await expect(names(page)).toHaveCount(2);
        await pass(page, times.back! - times.zooms[0]);
        expect(await scale()).toBe(1);
        await page.keyboard.press('ArrowLeft');
        await page.keyboard.press(' ');
        await pass(page, 30000);
        expect(await scale()).toBe(1);
        await expect(title(page)).toBeVisible();
    });

    test('the house of a photo stands under it; a photo only the research has is read when its turn comes', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        const lived = { events: [{ id: 'r1', type: 'residence', date: '1890', place: 'Hollowmere No. 16' }] };
        await setUp(page, [{ id: 'a', title: 'The house', w: 1500, h: 1000 }], { ...PEOPLE, c: { ...PEOPLE.c, ...lived } as SeedPerson });
        await page.evaluate(({ houseId }) => {
            const media = (window.Strom.DataManager.getData() as unknown as { media: Record<string, { dataUrl: string; regions: unknown[] }> }).media;
            media.a.regions = [{ id: 'h', kind: 'house', houseId, x: 0.2, y: 0.2, w: 0.6, h: 0.6, state: 'confirmed' }];
            const w = window as unknown as { __asked: string[] };
            w.__asked = [];
            const record = (sha: string) => ({ id: `archive:${sha}`, name: `${sha}.jpg`, title: `Only there ${sha}`, mimeType: 'image/jpeg', dataUrl: '', sizeBytes: 1, places: [] });
            const ids = ['a', 'archive:aa', 'archive:bb', 'archive:cc'];
            void window.Strom.UI.startSlideshow({
                source: { kind: 'photos', scope: 'given', title: 'T', ids }, items: ids.map(id => ({ id })),
                prefs: { advance: 'click', pace: 'medium', living: 'full', intro: false, details: ['house'] },
                files: new Map(['aa', 'bb', 'cc'].map(sha => [`archive:${sha}`, { record: record(sha), src: `archive:${sha}` }])),
                archive: async (sha: string) => {
                    w.__asked.push(sha);
                    return sha === 'bb' ? null : (await fetch(media.a.dataUrl)).blob();
                },
            } as never);
        }, { houseId: houseIdOf('Hollowmere', '16') });
        const asked = () => page.evaluate(() => (window as unknown as { __asked: string[] }).__asked);
        await expect(title(page)).toHaveText('The house');
        await expect(page.locator(`${SLIDE} .sst-under`)).toContainText('Hollowmere');
        await expect(page.locator(`${SLIDE} .sst-under`)).toContainText('16');
        expect(await outside(page)).toEqual([]);
        await expect.poll(asked).toEqual(['aa']);
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('Only there aa');
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('Only there cc');
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-failed')).toHaveText('1 photo did not load');
    });

    test('leaves the tree and the view as they were; the ground behind photos is plain', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await setUp(page, [{ id: 'a', title: 'A', date: '1912' }, { id: 'b', date: '1930' }]);
        await page.evaluate(() => window.Strom.UI.setViewMode?.('timeline'));
        const view = () => page.evaluate(() => window.Strom.TreeRenderer.getViewMode());
        const before = await view();
        await show(page, ['a', 'b'], { intro: true });
        await expect(page.locator(`${SLIDE} .sst-sub`)).toHaveText('2 photos · 1912–1930');
        await expect(page.locator('#tree-container')).toBeHidden();
        expect(await view()).toBe(before);
        await page.keyboard.press('ArrowRight');
        await expect(title(page)).toHaveText('A');
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/slideshow-photos/);
        expect(await view()).toBe(before);
    });
});

test('with reduced motion there is no zoom and a photo changes at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.install({ time: NOW });
    await setUp(page, [{ id: 'a', title: 'A', w: 1600, h: 1100, faces: FACES.slice(0, 2) }, { id: 'b', title: 'B' }]);
    await show(page, ['a', 'b'], { details: ['faceNames', 'faceZoom'] });
    await expect(title(page)).toHaveText('A');
    await pass(page, T.faceNamesAtMs + 50);
    await expect(names(page)).toHaveCount(2);
    await pass(page, 4000);
    expect(await page.locator(`${SLIDE} .sst-move`).evaluate(e => (e as HTMLElement).style.transform)).toBe('');
    await pass(page, T.photoMs.medium - 4000 - T.faceNamesAtMs + T.fadeInMs);
    await expect(title(page)).toHaveText('B');
    expect(await page.locator(SLIDE).evaluate(e => parseFloat(getComputedStyle(e).animationDuration))).toBeLessThanOrEqual(0.15);
});

for (const [label, viewport] of [
    ['a television', { width: 1920, height: 1080 }], ['a 4K television', { width: 3840, height: 2160 }], ['a tablet', { width: 1024, height: 768 }],
    ['a tablet held upright', { width: 768, height: 1024 }], ['a phone', { width: 390, height: 844 }], ['a phone held sideways', { width: 844, height: 390 }],
] as const) {
    test.describe(`photos on ${label}`, () => {
        test.use({ viewport });

        test('a wide, a tall, a small and a light one with long titles and names all fit', async ({ page }) => {
            await page.clock.setFixedTime(NOW);
            const people = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`n${i}`, {
                firstName: `Magdalisa${i}`, lastName: 'Varnholm-Brannocwald of Hollowmere', birthDate: '1870', deathDate: '1940',
            } as SeedPerson]));
            const eight = Array.from({ length: 8 }, (_, i) => ({ who: `n${i}`, x: 0.02 + i * 0.12, y: 0.3 + (i % 2) * 0.02, w: 0.07, h: 0.12 }));
            const long = 'The wedding at the mill under the Long Ridge near Great Brackwater upon the Long River, with the band and all the guests who came by the evening train';
            await setUp(page, [
                { id: 'wide', w: 1600, h: 1000, title: 'The wedding at the mill', date: '12.6.1912', faces: FACES, people: ['t'] },
                { id: 'tall', w: 900, h: 1300, title: 'Yselda at the window', faces: [{ who: 'y', x: 0.4, y: 0.2, w: 0.2, h: 0.2 }] },
                { id: 'small', w: 240, h: 180, title: 'A small one', date: '1912' },
                { id: 'light', w: 1600, h: 900, light: true, title: long, date: '~6.1912', faces: eight, people: ['c', 'y', 'q', 't', 'n0', 'n1'] },
            ], { ...PEOPLE, ...people });
            const ids = ['wide', 'tall', 'small', 'light'];
            await show(page, ids, { advance: 'click' });
            for (const id of ids) {
                await expect(title(page)).toContainText({ wide: 'wedding', tall: 'window', small: 'small', light: 'evening' }[id]!);
                await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
                if (process.env.SHOTS) await page.waitForTimeout(500);
                if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/f-${viewport.width}-${id}.png` });
                expect(await outside(page), id).toEqual([]);
                // Eight long names in a row would stand under each other's faces.
                if (id === 'light') await expect(names(page).first()).toHaveText('Magdalisa0');
                await expect(names(page)).toHaveCount({ wide: 3, tall: 1, small: 0, light: 8 }[id]!);
                if (id === 'small') {
                    const box = (await page.locator(`${SLIDE} .sst-picture`).boundingBox())!;
                    expect(box.width).toBeLessThanOrEqual(480);
                }
                await page.keyboard.press('ArrowRight');
            }
        });
    });
}

test('in German a long title, the people, the house and the card with the year fit in both themes', async ({ page }) => {
    await page.clock.setFixedTime(NOW);
    const lived = { events: [{ id: 'r1', type: 'residence', date: '1890', place: 'Hollowmere No. 16' }] };
    await setUp(page, [
        { id: 'a', w: 1600, h: 1000, title: 'Hochzeitsgesellschaft vor der Mühle', date: '~6.1912', faces: FACES, people: ['t'] },
        { id: 'b', w: 1500, h: 1000, title: 'Yselda', date: '1925' },
    ], { ...PEOPLE, c: { ...PEOPLE.c, ...lived } as SeedPerson });
    await page.evaluate(houseId => {
        const media = (window.Strom.DataManager.getData() as unknown as { media: Record<string, { regions: unknown[] }> }).media;
        media.a.regions.push({ id: 'h', kind: 'house', houseId, x: 0, y: 0, w: 1, h: 1, state: 'confirmed' });
        window.Strom.UI.setLanguage('de' as never);
    }, houseIdOf('Hollowmere', '16'));
    for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        for (const [width, height] of [[1920, 1080], [1440, 900], [1024, 768], [390, 844]]) {
            await page.setViewportSize({ width, height });
            await show(page, ['a', 'b'], { advance: 'click', byDate: true });
            const shot = async (id: string) => {
                if (process.env.SHOTS) await page.waitForTimeout(500);
                if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/de-${theme}-${width}-${id}.png` });
            };
            await expect(title(page)).toHaveText('Hochzeitsgesellschaft vor der Mühle');
            await expect(page.locator(`${SLIDE} .sst-under`)).toContainText('16');
            await expect(names(page)).toHaveCount(3);
            await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
            await shot('photo');
            expect(await outside(page), `${theme} ${width}`).toEqual([]);
            await page.keyboard.press('ArrowRight');
            await expect(page.locator(`${SLIDE} .sst-year`)).toHaveText('1925');
            await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
            await shot('year');
            expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
            await page.keyboard.press('Escape');
            await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
        }
    }
});
