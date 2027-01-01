/**
 * The screen of the slideshow (spec 056, part 2): the controls that come and
 * go, the display kept on, reduced motion, what a stop of a person looks like
 * and that nothing of it runs over the edge. Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedTree, SeedPerson } from './helpers';
import { extraAt, SLIDESHOW_TEMPO } from '../src/slideshow-tempo';

const NOW = new Date('2026-11-16T10:30:00Z');
const FADES_MS = SLIDESHOW_TEMPO.fadeOutMs + SLIDESHOW_TEMPO.fadeInMs;
const LONG_STORY = 'Letters went from the mill to four sisters in distant towns, each of them full of orchards, harvests, neighbours, weather '
    + 'and small village events, so the family never felt that anything at home had been missed. After the war she gathered those letters, '
    + 'bound them into three books and put them into the chest in the attic, where they waited for another fifty years.';

const PEOPLE: Record<string, SeedPerson> = {
    y: { firstName: 'Yselda', lastName: 'Fennick', gender: 'female', partners: ['c'], birthDate: '1834', deathDate: '1901', birthPlace: 'Hollowmere', deathPlace: 'Brackwater' },
    c: { firstName: 'Corvin', lastName: 'Varnholm', partners: ['y'], birthDate: '1830', deathDate: '1899' },
    t: { firstName: 'Tamsel', lastName: 'Varnholm', parents: ['c', 'y'] },
    m: {
        firstName: 'Magdalisa Ottilinde Josefara', lastName: 'Varnholm-Brannocwald of Hollowmere', gender: 'female', parents: ['c', 'y'],
        birthDate: '1861', deathDate: '1931', birthPlace: 'Hollowmere under the Long Ridge near Great Brackwater', deathPlace: 'New Fennickstead upon the Long River near Hollowmere',
        story: { text: LONG_STORY, status: 'approved' },
    } as SeedPerson,
    q: { firstName: 'Quillon', lastName: 'Varnholm', parents: ['c', 'y'], birthDate: '1990', birthPlace: 'Hollowmere' },
};

const NAME = '.sst-slide:not(.is-out) :is(.sst-person-name, .sst-title)';
const name = (page: Page) => page.locator(NAME);
const body = (page: Page) => page.locator('body');

interface Choices { advance?: 'auto' | 'click'; living?: string; intro?: boolean; details?: string[] }

async function show(page: Page, ids: string[], o: Choices = {}): Promise<void> {
    await page.evaluate(({ ids, o }) => window.Strom.UI.startSlideshow({
        source: { kind: 'persons', scope: 'given', title: 'The Varnholm family', ids }, items: ids.map(id => ({ id })),
        prefs: {
            advance: 'auto', pace: 'medium', living: 'full', intro: false,
            details: ['yearsPlaces', 'occupation', 'partnerChildren', 'story', 'morePhotos', 'house'], ...o,
        },
    } as never), { ids, o });
    await expect(body(page)).toHaveClass(/slideshow-mode/);
}

/** Two further photos with their person on them, and a portrait cut from a large one. */
async function addPhotos(page: Page): Promise<void> {
    await page.evaluate(() => {
        const draw = (w: number, h: number): string => {
            const c = document.createElement('canvas');
            [c.width, c.height] = [w, h];
            const x = c.getContext('2d')!;
            x.fillStyle = '#8a7650';
            x.fillRect(0, 0, w, h);
            x.fillStyle = '#e2cda3';
            x.fillRect(w * 0.3, h * 0.2, w * 0.4, h * 0.5);
            return c.toDataURL('image/jpeg', 0.8);
        };
        const dm = window.Strom.DataManager;
        const data = dm.getData() as unknown as { media?: Record<string, unknown>; persons: Record<string, Record<string, unknown>> };
        const file = (id: string, dataUrl: string, title: string, persons: string[]) => ({
            id, name: `${id}.jpg`, mimeType: 'image/jpeg', dataUrl, sizeBytes: dataUrl.length, kind: 'photo', title, date: '1912', places: persons.map(personId => ({ personId })),
        });
        data.media = {
            m1: file('m1', draw(1200, 800), 'A wedding at the mill under the Long Ridge', ['y', 'm']),
            m2: file('m2', draw(800, 1100), 'Harvest', ['y', 'm']),
            m3: file('m3', draw(1500, 1500), 'Portrait', ['c']),
        };
        data.persons.y.photo = draw(256, 256);
        data.persons.c.photo = draw(256, 256);
        data.persons.c.photoSource = { attachmentId: 'm3', region: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 } };
    });
}

/** What runs over the edge of the screen or over another part of the stop. */
const outside = (page: Page) => page.evaluate(() => {
    const out: string[] = [];
    const slide = document.querySelector('.sst-slide:not(.is-out)')!;
    for (const el of slide.querySelectorAll('.sst-text > *, .sst-portrait, .sst-extra, .sst-extra *')) {
        const r = el.getBoundingClientRect();
        if (r.width && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)) out.push(`${el.className} off the screen`);
    }
    const line = document.querySelector('.sst-progress')!.getBoundingClientRect();
    const told = [...slide.querySelectorAll('.sst-text > :not(.sst-extra), .sst-extra')].map(e => ({ e, r: e.getBoundingClientRect() }));
    told.forEach(({ e, r }, i) => {
        if (r.bottom > line.top + 0.5) out.push(`${e.className} over the line`);
        for (const { e: f, r: q } of told.slice(i + 1)) {
            if (r.right > q.left + 1 && q.right > r.left + 1 && r.bottom > q.top + 1 && q.bottom > r.top + 1) out.push(`${e.className} over ${f.className}`);
        }
    });
    return out;
});

for (const [width, height] of [[390, 844], [844, 390], [820, 1180], [1440, 900]]) {
    test(`${width}×${height}: a title and a name with a very long word stay inside their frame`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openApp(page);
        const word = 'Donaudampfschifffahrtsgesellschaftskapitänsfamilie';
        await seedTree(page, { w: { firstName: 'Ottilinde', lastName: word, birthDate: '1871' } }, 'Varnholm', 'w');
        await page.evaluate((title) => window.Strom.UI.startSlideshow({
            source: { kind: 'persons', scope: 'given', title, ids: ['w'] }, items: [{ id: 'w' }],
            prefs: { advance: 'click', pace: 'medium', living: 'full', intro: true, details: ['yearsPlaces'] },
        } as never), `${word} Varnholm`);
        const frame = () => name(page).evaluate(el => ({ over: el.scrollWidth > el.clientWidth + 1, size: parseFloat(getComputedStyle(el).fontSize) >= 14 }));
        await expect(page.locator('.sst-slide:not(.is-out) .sst-title')).toBeVisible();
        expect(await frame()).toEqual({ over: false, size: true });
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-slide:not(.is-out) .sst-person-name')).toBeVisible();
        expect(await frame()).toEqual({ over: false, size: true });
        expect(await outside(page)).toEqual([]);
    });
}

test.describe('the show on a computer', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the controls and the cursor come with a move and go after three seconds; the hint tells the keys', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        await show(page, ['y', 'c', 't']);
        const chrome = page.locator('.sst-chrome');
        const cursor = () => page.locator('#slideshow-overlay').evaluate(el => getComputedStyle(el).cursor);
        await expect(chrome).toBeHidden();
        expect(await cursor()).toBe('none');
        await page.mouse.move(300, 300);
        await page.mouse.move(360, 320);
        await expect(chrome).toBeVisible();
        expect(await cursor()).not.toBe('none');
        await expect(page.locator('.sst-hint')).toBeVisible();
        await expect(page.locator('.sst-show-name')).toHaveText('The Varnholm family');
        await expect(page.locator('.sst-position')).toHaveText('1 of 3');
        await expect(page.locator('.sst-progress i.is-done')).toHaveCount(1);
        await page.clock.fastForward(SLIDESHOW_TEMPO.controlsIdleMs + 50);
        await expect(chrome).toBeHidden();
        expect(await cursor()).toBe('none');
        // A key moves the show without the controls.
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toHaveText('Corvin Varnholm');
        await expect(chrome).toBeHidden();
        await expect(page.locator('.sst-progress i.is-done')).toHaveCount(2);
    });

    test('paused, it says so quietly and stands; a press on the picture goes on; Tab goes round its buttons only', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        await show(page, ['y', 'c', 't']);
        await page.keyboard.press(' ');
        await expect(page.locator('.sst-paused')).toBeVisible();
        await page.clock.fastForward((SLIDESHOW_TEMPO.maxMs + FADES_MS) * 3);
        await expect(name(page)).toHaveText('Yselda Fennick');
        // Paused, the arrows still move it and it stays paused.
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toHaveText('Corvin Varnholm');
        await expect(body(page)).toHaveClass(/slideshow-paused/);
        await page.mouse.click(500, 300);
        await expect(body(page)).not.toHaveClass(/slideshow-paused/);
        await page.clock.fastForward(SLIDESHOW_TEMPO.maxMs + FADES_MS);
        await expect(name(page)).toHaveText('Tamsel Varnholm');
        for (const label of ['Previous', 'Pause', 'Next', 'Exit slideshow', 'Previous']) {
            await page.keyboard.press('Tab');
            await expect(page.locator('#slideshow-overlay button:focus')).toHaveAttribute('aria-label', label);
        }
        // The space bar on a focused button presses that button.
        await page.keyboard.press(' ');
        await expect(name(page)).toHaveText('Corvin Varnholm');
        await expect(body(page)).not.toHaveClass(/slideshow-paused/);
    });

    test('paused up to the end: the end says nothing of a pause and Again plays', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        await show(page, ['y', 'c']);
        await page.keyboard.press(' ');
        for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-again')).toBeFocused();
        await expect(page.locator('.sst-paused')).toBeHidden();
        await page.keyboard.press('Enter');
        await expect(name(page)).toHaveText('Yselda Fennick');
        await expect(body(page)).not.toHaveClass(/slideshow-paused/);
        await page.clock.fastForward(SLIDESHOW_TEMPO.maxMs + FADES_MS);
        await expect(name(page)).toHaveText('Corvin Varnholm');
    });

    test('the display is kept on during the show, taken again after a return to the page, and let go at the end', async ({ page }) => {
        await page.addInitScript(() => {
            const w = window as unknown as { __locks: { asked: number; held: number } };
            w.__locks = { asked: 0, held: 0 };
            Object.defineProperty(navigator, 'wakeLock', {
                configurable: true,
                value: {
                    request: async () => {
                        w.__locks.asked++;
                        w.__locks.held++;
                        const lock = Object.assign(new EventTarget(), {
                            released: false,
                            release: async () => { if (!lock.released) { lock.released = true; w.__locks.held--; lock.dispatchEvent(new Event('release')); } },
                        });
                        (w as unknown as { __last: unknown }).__last = lock;
                        return lock;
                    },
                },
            });
        });
        const locks = () => page.evaluate(() => (window as unknown as { __locks: { asked: number; held: number } }).__locks);
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        expect((await locks()).asked).toBe(0);
        await show(page, ['y', 'c']);
        await expect.poll(async () => (await locks()).held).toBe(1);
        // The browser lets go of it when the page is hidden.
        await page.evaluate(async () => {
            await (window as unknown as { __last: { release(): Promise<void> } }).__last.release();
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await expect.poll(locks).toEqual({ asked: 2, held: 1 });
        await page.keyboard.press('Escape');
        await expect.poll(async () => (await locks()).held).toBe(0);
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
        expect((await locks()).asked).toBe(2);
    });

    test('a stop tells the years, the places and the facts; a person without data only the name, one alive as chosen', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        const slide = page.locator('.sst-slide:not(.is-out)');
        await show(page, ['y', 't', 'q'], { advance: 'click' });
        await expect(slide.locator('.sst-years')).toHaveText('1834 – 1901');
        await expect(slide.locator('.sst-places')).toHaveText(/^\* Hollowmere\s·\s† Brackwater$/);
        await expect(slide.locator('.sst-sentence')).toContainText('Corvin Varnholm');
        await expect(slide.locator('.sst-portrait')).toHaveCount(0);
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toHaveText('Tamsel Varnholm');
        await expect(slide.locator('.sst-text > *')).toHaveCount(1);
        await page.keyboard.press('ArrowRight');
        await expect(slide.locator('.sst-years')).toHaveText('* 1990');
        await page.keyboard.press('Escape');
        await show(page, ['q'], { living: 'nameAndPhoto' });
        await expect(name(page)).toHaveText('Quillon Varnholm');
        await expect(slide.locator('.sst-text > *')).toHaveCount(1);
        // One person: nothing to count.
        await expect(page.locator('.sst-position')).toBeEmpty();
        await expect(page.locator('.sst-progress')).toBeEmpty();
    });

    test('further photos come during the stop, a portrait with a large original is drawn large', async ({ page }) => {
        await page.clock.install({ time: NOW });
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        await addPhotos(page);
        await show(page, ['y', 'c']);
        const extra = page.locator('.sst-slide:not(.is-out) .sst-extra');
        await expect(extra).toHaveCount(1);
        await expect(extra).not.toHaveClass(/is-in/);
        const at = extraAt({ kind: 'person', birth: {}, partner: {}, extra: {} }, 'medium')!;
        await page.clock.fastForward(at + 50);
        await expect(extra).toHaveClass(/is-in/);
        await expect(extra.locator('.sst-more')).toHaveCount(2);
        // The title gives way, the year stays.
        await expect(extra.locator('.sst-more-title').first()).toContainText('1912');
        await expect(page.locator('.sst-slide:not(.is-out) .sst-portrait img')).toBeVisible();
        // The large one is cut while the stop before stands; a move made sooner keeps the small one.
        await expect(async () => {
            await page.keyboard.press('ArrowLeft');
            await expect(name(page)).toHaveText('Yselda Fennick');
            await page.keyboard.press('ArrowRight');
            await expect(page.locator('.sst-slide:not(.is-out) .sst-portrait.is-sharp canvas')).toBeVisible({ timeout: 500 });
        }).toPass();
        expect(await outside(page)).toEqual([]);
    });

    test('text from the tree is text, never markup', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openApp(page);
        await seedTree(page, { a: { firstName: '<img src=x onerror="window.__x=1">Ada', lastName: 'Fennick', birthDate: '1850', deathDate: '1900', birthPlace: '<b>Mill</b>' } }, 'Fennick', 'a');
        await show(page, ['a'], { intro: true });
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toContainText('<img src=x');
        await expect(page.locator('.sst-places')).toContainText('<b>Mill</b>');
        await expect(page.locator('#sst-stage img, .sst-stage b')).toHaveCount(0);
        expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
    });

    test('hundreds of people: one line instead of pieces, the counter goes with it, two slides at most', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await openApp(page);
        const many: Record<string, SeedPerson> = {};
        for (let i = 0; i < 300; i++) many[`p${i}`] = { firstName: `Corvin${i}`, lastName: 'Varnholm', birthDate: String(1700 + i % 200), deathDate: String(1750 + i % 200) };
        await seedTree(page, many, 'Varnholm', 'p0');
        await show(page, Object.keys(many), { advance: 'click', intro: true });
        await expect(name(page)).toHaveText('The Varnholm family');
        await expect(page.locator('.sst-sub')).toContainText('300');
        for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
        await expect(page.locator('.sst-position')).toHaveText('40 of 300');
        await expect(name(page)).toHaveText('Corvin39 Varnholm');
        await expect(page.locator('.sst-progress > i')).toHaveCount(0);
        await expect(page.locator('.sst-bar')).toHaveCount(1);
        expect(await page.locator('.sst-slide').count()).toBeLessThanOrEqual(2);
    });
});

test.describe('the show with reduced motion', () => {
    test.use({ viewport: { width: 1440, height: 900 }, contextOptions: { reducedMotion: 'reduce' } });

    test('nothing flies: the tree stands at the person at once and the text changes in a moment', async ({ page }) => {
        await openApp(page);
        await seedTree(page, PEOPLE, 'Varnholm', 'c');
        await show(page, ['y', 'c', 'm'], { advance: 'click' });
        await expect(name(page)).toHaveText('Yselda Fennick');
        const moved = await page.evaluate(async () => {
            const at = () => { const t = window.Strom.ZoomPan.getTransform(); return `${t.tx.toFixed(1)} ${t.ty.toFixed(1)}`; };
            window.Strom.UI.slideshowKey('ArrowRight');
            const first = at();
            await new Promise(r => setTimeout(r, 300));
            return { first, later: at(), slides: document.querySelectorAll('.sst-slide').length };
        });
        expect(moved.later).toBe(moved.first);
        expect(moved.slides).toBe(1);
        const longest = await page.locator('.sst-slide').evaluate(el => Math.max(...getComputedStyle(el).animationDuration.split(',').map(parseFloat)));
        expect(longest * 1000).toBeLessThanOrEqual(SLIDESHOW_TEMPO.reducedMs);
    });
});

for (const [label, viewport] of [
    ['a television', { width: 1920, height: 1080 }], ['a 4K television', { width: 3840, height: 2160 }], ['a tablet', { width: 1024, height: 768 }],
    ['a tablet held upright', { width: 768, height: 1024 }], ['a phone', { width: 390, height: 844 }], ['a small phone', { width: 360, height: 640 }],
    ['a phone held sideways', { width: 844, height: 390 }],
] as const) {
    test.describe(`the show on ${label}`, () => {
        test.use({ viewport });

        test('the house of a person with a long name, with its picture and beside the portrait, fits', async ({ page }) => {
            await page.clock.setFixedTime(NOW);
            await openApp(page);
            const lived = (year: string) => [{ id: `r${year}`, type: 'residence', date: year, place: 'Great Brackwater under the Long Ridge, house No. 16' }];
            await seedTree(page, {
                m: { ...PEOPLE.m, parents: undefined, events: lived('1890') } as SeedPerson,
                y: { ...PEOPLE.y, partners: undefined, events: lived('1880') } as SeedPerson,
            }, 'Varnholm', 'm');
            await page.evaluate(() => {
                const c = document.createElement('canvas');
                [c.width, c.height] = [256, 256];
                c.getContext('2d')!.fillRect(0, 0, 256, 256);
                const src = c.toDataURL('image/jpeg');
                const data = window.Strom.DataManager.getData() as unknown as { houses?: Record<string, unknown>; persons: Record<string, { photo?: string }> };
                data.persons.y.photo = src;
                (window as unknown as { __house: string }).__house = src;
            });
            await show(page, ['m', 'y'], { advance: 'click' });
            for (const who of ['Magdalisa', 'Yselda']) {
                await expect(name(page)).toContainText(who);
                await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
                await expect(page.locator('.sst-slide .sst-house-no')).toContainText('16');
                await expect(page.locator('.sst-slide .sst-house-town')).toContainText('Great Brackwater');
                expect(await outside(page)).toEqual([]);
                if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/h-${viewport.width}-${who}.png` });
                await page.keyboard.press('ArrowRight');
            }
        });

        test('a long name, long places, a long story and photos all fit', async ({ page }) => {
            await page.clock.setFixedTime(NOW);
            await openApp(page);
            await seedTree(page, PEOPLE, 'Varnholm', 'c');
            await addPhotos(page);
            await show(page, ['m', 'y', 'c'], { advance: 'click', intro: true });
            expect(await outside(page)).toEqual([]);
            for (const who of ['Magdalisa', 'Yselda', 'Corvin']) {
                await page.keyboard.press('ArrowRight');
                await expect(name(page)).toContainText(who);
                await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
                expect(await outside(page)).toEqual([]);
                await expect(page.locator('.sst-slide .sst-years')).toBeVisible();
            }
            await page.keyboard.press('ArrowRight');
            await expect(page.locator('.sst-again')).toBeVisible();
            expect(await outside(page)).toEqual([]);
        });
    });
}
