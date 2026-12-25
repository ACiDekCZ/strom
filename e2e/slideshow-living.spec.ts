/**
 * The slideshow with the living left out names none of them anywhere (1225 N1,
 * N2): not in a story, a title, a house's name, the show's own name nor for a
 * screen reader; the three kinds with the three choices. And what a stop must
 * hold on a phone held sideways: whole lines and titles that say something
 * (N3, N4), the name of the show until its end (N5). Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp } from './helpers';

const NOW = new Date('2026-11-16T10:30:00Z');
const HOUSE = 'horni lhotka|12';
const DETAILS = {
    persons: ['yearsPlaces', 'occupation', 'partnerChildren', 'story', 'house'],
    houses: ['whoLived', 'period', 'bornHere', 'oldNumbers', 'houseStory'],
    photos: ['date', 'faceNames', 'ages', 'house'],
};
const SLIDE = '.sst-slide:not(.is-out)';
const LONG = 'Letters went from the mill to four sisters in distant towns, each of them full of orchards, harvests and neighbours, and of the long winters when the river froze and nobody could cross it. After the war the letters were bound into three books and read aloud every year on the eve of the fair.';

const person = (id: string, firstName: string, lastName: string, more: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...more });

/** Every text a user can write names Rozmarýna, who lives, and Kvido, who is dead. */
const TEXT = 'Rozmarýna Želvířová and Kvido Krápala stand at the mill.';
const TREE = {
    persons: {
        old: person('old', 'Radovan', 'Želvíř', {
            birthDate: '1846', birthPlace: 'Horní Lhotka', birthAddress: 'čp. 12', deathDate: '1911', deathPlace: 'Horní Lhotka', deathAddress: 'čp. 12',
            story: { text: TEXT, status: 'approved' }, events: [{ id: 'e1', type: 'occupation', note: 'miller for Rozmarýna Želvířová' }],
        }),
        kvido: person('kvido', 'Kvido', 'Krápala', { birthDate: '1850', deathDate: '1919' }),
        alive: person('alive', 'Rozmarýna', 'Želvířová', { gender: 'female', birthDate: '1998' }),
        long: person('long', 'Maxmilián Ferdinand Bonaventura', 'Želvíř-Krápalovský z Lhotky', {
            birthDate: '1842', birthPlace: 'Horní Lhotka pod Dlouhým hřebenem u Bělokamene', deathDate: '1899', deathPlace: 'Horní Lhotka pod Dlouhým hřebenem u Bělokamene',
            story: { text: LONG, status: 'approved' },
        }),
    },
    partnerships: {},
    places: { 'horni lhotka pod dlouhym hrebenem u belokamene': { lat: 49.7, lon: 16.2 } },
};

async function setUp(page: Page): Promise<void> {
    await page.route(/^https?:\/\/(?!localhost|127\.)/, route => route.abort());
    await page.clock.setFixedTime(NOW);
    await openApp(page);
    await page.evaluate(async ({ tree, HOUSE, TEXT }) => {
        const draw = (w: number, h: number): string => {
            const c = document.createElement('canvas');
            [c.width, c.height] = [w, h];
            const x = c.getContext('2d')!;
            x.fillStyle = '#8a7650';
            x.fillRect(0, 0, w, h);
            return c.toDataURL('image/jpeg', 0.8);
        };
        const S = window.Strom;
        const file = (id: string, title: string, who: string, w: number, h: number) =>
            ({ id, name: `${id}.jpg`, mimeType: 'image/jpeg', dataUrl: draw(w, h), sizeBytes: 900, kind: 'photo', title, date: '1912', places: [{ personId: who }] });
        const persons = structuredClone(tree.persons) as Record<string, Record<string, unknown>>;
        persons.long.photo = draw(256, 256);
        await S.DataManager.importAsNewTree({
            ...tree, persons, houses: { [HOUSE]: { name: TEXT } },
            media: {
                p1: file('p1', TEXT, 'old', 1200, 800),
                p2: file('p2', 'A wedding at the mill under the Long Ridge with all the neighbours', 'long', 1200, 750),
                p3: file('p3', 'North side of the mill', 'long', 900, 1500),
            },
        } as never, 'Želvíř');
        // The settings of another test never decide which pictures run.
        document.documentElement.requestFullscreen = () => Promise.reject(new Error('off'));
        S.UI.dismissUndoToast();
    }, { tree: TREE, HOUSE, TEXT });
}

async function show(page: Page, source: Record<string, unknown>, ids: string[], prefs: Record<string, unknown>): Promise<void> {
    await page.evaluate(({ source, ids, prefs }) => window.Strom.UI.startSlideshow({
        source, items: ids.map(id => ({ id })), prefs: { advance: 'click', pace: 'medium', living: 'full', intro: true, ...prefs },
    } as never), { source, ids, prefs });
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
}

/** The whole overlay as it stands: texts, attributes, what a screen reader is told. */
const whole = (page: Page) => page.locator('#slideshow-overlay').evaluate(el => el.outerHTML);

/** Every slide of a show, the intro and the end included. */
async function through(page: Page): Promise<string> {
    const seen: string[] = [];
    for (let i = 0; i < 8; i++) {
        await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
        seen.push(await whole(page));
        if (await page.locator('.sst-again').count()) break;
        await page.keyboard.press('ArrowRight');
    }
    await expect(page.locator('.sst-again')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
    return seen.join('\n');
}

for (const kind of ['persons', 'houses', 'photos'] as const) {
    test(`the living named in the texts of a show of ${kind}: left out, by the name, everything`, async ({ page }) => {
        await setUp(page);
        const before = await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()));
        const ids = { persons: ['old'], houses: [HOUSE], photos: ['p1'] }[kind];
        for (const living of ['omit', 'nameAndPhoto', 'full'] as const) {
            const source = { kind, scope: 'given', title: 'Things of Rozmarýna Želvířová', ids };
            await show(page, source, ids, { living, details: DETAILS[kind] });
            const html = await through(page);
            if (living === 'omit') {
                expect(html, living).not.toMatch(/Rozmar/);
                expect(html, living).toContain('living person (left out)');
            } else expect(html, living).toContain('Things of Rozmarýna Želvířová');
            // The dead are named in the same text whatever the choice.
            expect(html, living).toContain('Kvido Krápala');
            if (living !== 'omit') expect(html, living).toContain('Rozmarýna Želvířová and Kvido');
        }
        expect(await page.evaluate(() => JSON.stringify(window.Strom.DataManager.getData()))).toBe(before);
    });
}

test('the ancestors of a living person: left out, the show does not say whose they are', async ({ page }) => {
    await setUp(page);
    for (const [scope, bare] of [['ancestors', 'Ancestors'], ['descendants', 'Descendants']] as const) {
        const source = { kind: 'persons', scope, personId: 'alive' };
        await show(page, source, ['kvido'], { living: 'omit', details: ['yearsPlaces'] });
        await expect(page.locator('#sst-name')).toHaveText(bare);
        expect(await through(page)).not.toMatch(/Rozmar/);
        await show(page, source, ['kvido'], { living: 'nameAndPhoto', details: ['yearsPlaces'] });
        await expect(page.locator('#sst-name')).toHaveText(`${bare} of Rozmarýna Želvířová`);
        await through(page);
    }
});

test('a person deleted during the show stays its name at the end', async ({ page }) => {
    await setUp(page);
    await show(page, { kind: 'persons', scope: 'descendants', personId: 'kvido' }, ['old'], { details: ['yearsPlaces'] });
    await page.keyboard.press('ArrowRight');
    await expect(page.locator(`${SLIDE} .sst-person-name`)).toContainText('Radovan');
    await page.evaluate(() => window.Strom.DataManager.deletePerson('kvido' as never));
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.sst-again')).toBeVisible();
    await expect(page.locator(SLIDE)).toContainText('Descendants of Kvido Krápala');
});

for (const [width, height] of [[844, 390], [1440, 900], [1024, 768], [390, 844]] as const) {
    for (const extra of ['birthMap', 'morePhotos']) {
        test(`${width}×${height}: a long story ends with a whole line, titles say something, no dot ends a line (${extra})`, async ({ page }) => {
            await page.setViewportSize({ width, height });
            await setUp(page);
            await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
            // The fonts come only with the first slide: what was measured before them is measured again.
            await show(page, { kind: 'persons', scope: 'given', title: 'X', ids: ['long'] }, ['long'], { details: ['yearsPlaces', 'story', extra], intro: false });
            await expect(page.locator(`${SLIDE} .sst-extra`)).toHaveClass(/is-in/);
            await expect(page.locator('.sst-slide.is-out')).toHaveCount(0);
            if (process.env.SHOTS) await page.waitForTimeout(700);
            if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/living-de-${width}-${extra}.png` });
            await page.evaluate(() => document.fonts.ready.then(() => undefined));
            const seen = await page.locator(SLIDE).evaluate(slide => {
                const story = slide.querySelector<HTMLElement>('.sst-story');
                const text = slide.querySelector<HTMLElement>('.sst-text')!, region = slide.querySelector<HTMLElement>('.sst-region')!;
                const places = [...slide.querySelectorAll<HTMLElement>('.sst-places span')];
                const dot = slide.querySelector<HTMLElement>('.sst-places i');
                return {
                    lines: story ? story.getBoundingClientRect().height / parseFloat(getComputedStyle(story).lineHeight) : 0,
                    cut: !!story && story.scrollHeight > story.clientHeight + 2, clamp: story ? getComputedStyle(story).webkitLineClamp : '',
                    over: Math.max(text.getBoundingClientRect().bottom - region.getBoundingClientRect().bottom, text.scrollHeight - region.clientHeight),
                    apart: places.length > 1 && places[1].offsetTop > places[0].offsetTop, dot: !!dot && getComputedStyle(dot).visibility === 'visible',
                    titles: [...slide.querySelectorAll<HTMLElement>('.sst-more-title span:first-child')].filter(e => e.getClientRects().length && e.scrollWidth > e.clientWidth)
                        .map(e => e.textContent!.length * e.clientWidth / e.scrollWidth),
                    years: [...slide.querySelectorAll<HTMLElement>('.sst-more-title')].map(e => e.innerText.includes('1912')),
                };
            });
            expect(Math.abs(seen.lines - Math.round(seen.lines)), `${seen.lines} lines`).toBeLessThan(0.1);
            if (seen.cut) expect(seen.clamp).not.toBe('none');
            expect(seen.over).toBeLessThanOrEqual(1);
            expect(seen.apart && seen.dot).toBe(false);
            for (const letters of seen.titles) expect(letters).toBeGreaterThanOrEqual(12);
            expect(seen.years).toEqual(extra === 'morePhotos' ? [true, true] : []);
        });
    }
}
