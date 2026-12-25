/**
 * What a stop of a person has under its text (spec 056 §5): the map of the
 * birthplace, the picture of the entry in a register and the time axis, only
 * where there is something to show; and one evening over all three kinds:
 * people, photos and houses. Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');
const ALL = ['yearsPlaces', 'occupation', 'partnerChildren', 'story', 'relationship', 'house', 'birthMap', 'morePhotos', 'registerEntry', 'timeline'];
const SLIDE = '.sst-slide:not(.is-out)';
const extra = (page: Page) => page.locator(`${SLIDE} .sst-extra`);
const name = (page: Page) => page.locator(`${SLIDE} .sst-person-name`);

const person = (id: string, firstName: string, lastName: string, more: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more });

/**
 * map: a birthplace on the map; entry: a baptism in a register; axis: only years; long: long names everywhere and a portrait;
 * alive: a living woman whose birth has an entry too; bare: only a name.
 */
const TREE = {
    persons: {
        map: person('map', 'Radovan', 'Želvíř', { birthDate: '1810', birthPlace: 'Horní Lhotka', deathDate: '1874', partnerships: ['u'], childIds: ['axis', 'long'] }),
        wife: person('wife', 'Apolena', 'Krápalová', { gender: 'female', birthDate: '1815', deathDate: '1880', partnerships: ['u'], childIds: ['axis', 'long'] }),
        entry: person('entry', 'Kvido', 'Krápala', { birthDate: '1846', deathDate: '1901', birthSourceIds: ['s1'] }),
        axis: person('axis', 'Čeněk', 'Želvíř', {
            birthDate: '~1840', deathDate: '1911', parentIds: ['map', 'wife'],
            events: [{ id: 'm1', type: 'military', date: '1861' }, { id: 'm2', type: 'emigration', date: '1862' }, { id: 'm3', type: 'immigration', date: '1863' }],
        }),
        long: person('long', 'Vendelína Apolonie Josefína', 'Krápalová-Šlapetná z Lhotky', {
            gender: 'female', birthDate: '1842', birthPlace: 'Horní Lhotka pod Dlouhým hřebenem u Bělokamene', deathDate: '1899', parentIds: ['map', 'wife'], birthSourceIds: ['s1'],
            events: [{ id: 'l1', type: 'military', date: '1861' }, { id: 'l2', type: 'emigration', date: '1862' }, { id: 'l3', type: 'immigration', date: '1863' }],
            story: { text: 'Letters went from the mill to four sisters in distant towns, each of them full of orchards, harvests and neighbours. After the war the letters were bound into three books.', status: 'approved' },
        }),
        alive: person('alive', 'Rozárka', 'Želvířová', { gender: 'female', birthDate: '1998', birthSourceIds: ['s2'] }),
        bare: person('bare', 'Bonifác', 'Šlapetný'),
        resident: person('resident', 'Kryšpín', 'Šlapetný', { birthDate: '1821', birthPlace: 'Horní Lhotka', birthAddress: 'čp. 12', deathDate: '1890', deathPlace: 'Horní Lhotka', deathAddress: 'čp. 12' }),
    },
    partnerships: { u: { id: 'u', person1Id: 'map', person2Id: 'wife', childIds: ['axis', 'long'], status: 'married', startDate: '1838' } },
    places: { 'horni lhotka': { lat: 49.951, lon: 15.803 }, 'horni lhotka pod dlouhym hrebenem u belokamene': { lat: 49.7, lon: 16.2 } },
};

async function setUp(page: Page): Promise<string[]> {
    const outside: string[] = [];
    await page.route(/^https?:\/\/(?!localhost|127\.)/, route => { outside.push(route.request().url()); return route.abort(); });
    await openApp(page);
    await page.evaluate(async tree => {
        const draw = (w: number, h: number, lines = false): string => {
            const c = document.createElement('canvas');
            [c.width, c.height] = [w, h];
            const x = c.getContext('2d')!;
            x.fillStyle = lines ? '#e6d9b8' : '#8a7650';
            x.fillRect(0, 0, w, h);
            x.fillStyle = lines ? '#4a3a22' : '#e2cda3';
            if (lines) for (let y = 30; y < h; y += 46) for (let i = 20; i < w - 60; i += 70) x.fillRect(i, y + (i % 9), 52, 5);
            else x.fillRect(w * 0.3, h * 0.2, w * 0.4, h * 0.5);
            return c.toDataURL('image/jpeg', 0.8);
        };
        const S = window.Strom;
        const clip = (id: string) => ({ id, title: 'WORK sign. 12', reference: 'WORK fol. 23', excerpts: [{ id: `x${id}`, dataUrl: draw(1200, 260, true), width: 1200, height: 260, sizeBytes: 900, caption: 'WORK' }] });
        const file = (id: string, title: string, who: string) => ({
            id, name: `${id}.jpg`, mimeType: 'image/jpeg', dataUrl: draw(1200, 800), sizeBytes: 900, kind: 'photo', title, date: '1912', places: [{ personId: who }],
        });
        const persons = structuredClone(tree.persons) as Record<string, Record<string, unknown>>;
        persons.long.photo = draw(256, 256);
        await S.DataManager.importAsNewTree({
            ...tree, persons, sources: { s1: clip('s1'), s2: clip('s2') }, media: { p1: file('p1', 'At the mill', 'bare'), p2: file('p2', 'Harvest', 'bare') },
        } as never, 'Želvíř');
        S.UI.dismissUndoToast();
    }, TREE);
    return outside;
}

async function show(page: Page, kind: 'persons' | 'photos' | 'houses', ids: string[], details: string[]): Promise<void> {
    await page.evaluate(({ kind, ids, details }) => window.Strom.UI.startSlideshow({
        source: { kind, scope: 'given', title: 'The Želvíř family', ids }, items: ids.map(id => ({ id })),
        prefs: { advance: 'click', pace: 'medium', living: 'full', intro: true, details },
    } as never), { kind, ids, details });
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
}

/** What runs over the edge of the screen, over the line of the progress or over another part of the stop. */
const outside = (page: Page) => page.evaluate(() => {
    const out: string[] = [];
    const slide = document.querySelector('.sst-slide:not(.is-out)')!;
    const box = (e: Element) => e.getBoundingClientRect();
    for (const el of slide.querySelectorAll('.sst-text > *, .sst-portrait, .sst-extra, .sst-extra :is(img, b, span, i)')) {
        const r = box(el);
        if (r.width && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)) out.push(`${el.className || el.tagName} off the screen`);
    }
    const line = box(document.querySelector('.sst-progress')!);
    const meet = (a: Element, b: Element): void => {
        const [r, q] = [box(a), box(b)];
        if (r.right > q.left + 1 && q.right > r.left + 1 && r.bottom > q.top + 1 && q.bottom > r.top + 1) out.push(`${a.className || a.textContent} over ${b.className || b.textContent}`);
    };
    const region = slide.querySelector('.sst-region')!;
    if (region.scrollWidth > region.clientWidth + 1) out.push('wider than its place');
    if (Number(getComputedStyle(slide).getPropertyValue('--fit')) < 0.7) out.push('made too small');
    const told = [...slide.querySelectorAll('.sst-text > :not(.sst-extra), .sst-extra')];
    told.forEach((e, i) => {
        if (box(e).bottom > line.top + 0.5) out.push(`${e.className} over the line`);
        for (const f of told.slice(i + 1)) meet(e, f);
    });
    for (const tag of ['b', 'span']) {
        const words = [...slide.querySelectorAll(`.sst-life-point ${tag}`)];
        words.forEach((e, i) => { for (const f of words.slice(i + 1)) meet(e, f); });
    }
    return out;
});

/** SHOTS=<folder>: the pictures for a look (never in CI). */
async function shot(page: Page, id: string): Promise<void> {
    if (!process.env.SHOTS) return;
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${process.env.SHOTS}/${id}.png` });
}

test.describe('the details under a person', () => {
    test.use({ viewport: { width: 1920, height: 1080 } });

    test('one evening goes through people, photos and houses whole; each stop has at most one detail and nothing of the work', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        const asked = await setUp(page);
        const errors: string[] = [];
        page.on('pageerror', e => errors.push(e.message));

        const ids = ['map', 'entry', 'axis', 'bare', 'alive', 'long'];
        const kinds = ['birthMap', 'registerEntry', 'timeline', 'morePhotos', null, 'birthMap'];
        await show(page, 'persons', ids, ALL);
        await expect(page.locator(`${SLIDE} .sst-title`)).toHaveText('The Želvíř family');
        for (const [i, kind] of kinds.entries()) {
            await page.keyboard.press('ArrowRight');
            await expect(page.locator('.sst-position')).toHaveText(`${i + 1} of ${ids.length}`);
            await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
            if (kind) {
                await expect(extra(page)).toHaveClass(/is-in/);
                await expect(extra(page)).toHaveAttribute('data-extra', kind);
            } else await expect(extra(page)).toHaveCount(0);
            const html = await page.locator(SLIDE).innerHTML();
            expect(html).not.toMatch(/WORK|sign\.|fol\./);
            expect(await outside(page), ids[i]).toEqual([]);
            await shot(page, `1920-${ids[i]}`);
        }
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('body')).toHaveAttribute('data-slideshow', 'end');
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);

        await show(page, 'photos', ['p1', 'p2'], ['date', 'faceNames']);
        for (const title of ['At the mill', 'Harvest']) {
            await page.keyboard.press('ArrowRight');
            await expect(page.locator(`${SLIDE} .sst-photo-title`)).toHaveText(title);
        }
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('body')).toHaveAttribute('data-slideshow', 'end');
        await page.keyboard.press('Escape');

        await show(page, 'houses', ['horni lhotka|12'], ['whoLived', 'period']);
        await page.keyboard.press('ArrowRight');
        await expect(page.locator(`${SLIDE} .sst-house-number`)).toContainText('12');
        await expect(page.locator(`${SLIDE} .sst-family-name`)).toHaveText(['Šlapetný']);
        await page.keyboard.press('ArrowRight');
        await expect(page.locator('body')).toHaveAttribute('data-slideshow', 'end');
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
        expect(errors).toEqual([]);
        // The map of the birthplace asks nobody for anything, neither do the others.
        expect(asked).toEqual([]);
    });

    test('the map has the point in the region with the town’s name; the axis its points in the order of time', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await setUp(page);
        await show(page, 'persons', ['map', 'axis'], ['yearsPlaces', 'birthMap', 'timeline']);
        await page.keyboard.press('ArrowRight');
        await expect(extra(page).locator('.sst-birth-dot span')).toHaveText('Horní Lhotka');
        const drawn = await extra(page).evaluate(el => {
            const box = el.querySelector('.sst-birth-map')!.getBoundingClientRect();
            return [...el.querySelectorAll('path')].some(p => { const r = p.getBoundingClientRect(); return r.right > box.left && r.left < box.right && r.bottom > box.top && r.top < box.bottom; });
        });
        expect(drawn).toBe(true);
        await page.keyboard.press('ArrowRight');
        await expect(name(page)).toHaveText('Čeněk Želvíř');
        await expect(extra(page).locator('.sst-life-point b')).toHaveText(['about 1840', '1861', '1862', '1863', '1911']);
        await expect(extra(page).locator('.sst-life-point span')).toHaveText(['birth', 'military service', 'emigration', 'immigration', 'death']);
    });

    test('the dialog offers a detail only where somebody has it, with the count', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await setUp(page);
        const offered = (ids: string[]) => page.evaluate(ids => {
            const list = window.Strom.DataManager.createPersonList({ name: `Of ${ids.length}`, dynamic: false, personIds: ids as never[], sort: 'manual' } as never) as unknown as { id: string };
            window.Strom.UI.showSlideshowDialog({ source: { kind: 'persons', scope: 'list', listId: list.id }, from: 'list', returnFocus: null } as never);
            const d = document.getElementById('slideshow-dialog')!;
            d.querySelector<HTMLElement>('[aria-expanded="false"]')?.click();
            return [...d.querySelectorAll('.ssd-body label')].map(l => l.textContent!.replace(/\s+/g, ' ').trim());
        }, ids);
        const all = (await offered(['map', 'entry', 'axis', 'long', 'alive', 'bare'])).join('|');
        for (const word of ['Birthplace map', 'Register entry', 'Timeline', 'More photos']) expect(all).toContain(word);
        await shot(page, '1920-dialog');
        await page.keyboard.press('Escape');
        const none = (await offered(['bare', 'alive'])).join('|');
        for (const word of ['Birthplace map', 'Register entry', 'Timeline']) expect(none).not.toContain(word);
    });
});

for (const theme of ['light', 'dark'] as const) {
    test(`in German every detail with a long name fits on every screen, ${theme}`, async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await page.emulateMedia({ colorScheme: theme });
        await setUp(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        for (const [width, height] of [[3840, 2160], [1440, 900], [1024, 768], [390, 844], [844, 390]]) {
            await page.setViewportSize({ width, height });
            for (const detail of ['birthMap', 'registerEntry', 'timeline']) {
                // With a portrait and a story, and alone.
                for (const id of detail === 'timeline' ? ['long', 'axis'] : detail === 'birthMap' ? ['long', 'map'] : ['long', 'entry']) {
                    await show(page, 'persons', [id], ['yearsPlaces', 'partnerChildren', 'story', detail]);
                    await page.keyboard.press('ArrowRight');
                    await expect(extra(page)).toHaveAttribute('data-extra', detail);
                    await expect(extra(page)).toHaveClass(/is-in/);
                    await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
                    expect.soft(await outside(page), `${width}×${height} ${id} ${detail}`).toEqual([]);
                    await shot(page, `de-${theme}-${width}-${id}-${detail}`);
                    await page.keyboard.press('Escape');
                    await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
                }
            }
        }
    });
}
