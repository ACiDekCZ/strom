/**
 * The slideshow of houses (spec 056 §6, §2): the map flies from house to house
 * and the text and the picture come after it; a house without a place, a
 * picture or people goes through too; without the internet, without the
 * consent to the map's background and with reduced motion; and the places it
 * starts from. Invented names only.
 */

import { test, expect, Page } from '@playwright/test';
import { openApp, seedSetting } from './helpers';
import { collectHouses } from '../src/houses';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const NOW = new Date('2026-11-16T10:30:00Z');
const H12 = 'horni lhotka|12', H3 = 'horni lhotka|3', B7 = 'belokamen|7', S1 = 'zelvi samota|1', L5 = 'horni lhotka|5';
const ALL = [H12, H3, B7, S1, L5];

const person = (id: string, firstName: string, lastName: string, extra: Record<string, unknown> = {}) =>
    ({ id, firstName, lastName, gender: 'male', isPlaceholder: false, partnerships: [], parentIds: [], childIds: [], ...extra });
const at = (town: string, no: string, born: string, died?: string) => ({
    birthPlace: town, birthAddress: `čp. ${no}`, birthDate: born, ...(died ? { deathPlace: town, deathAddress: `čp. ${no}`, deathDate: died } : {}),
});
const PERSONS = {
    a: person('a', 'Radovan', 'Želvíř', at('Horní Lhotka', '12', '1810', '1874')),
    b: person('b', 'Kvido', 'Krápala', at('Horní Lhotka', '12', '1846', '1901')),
    c: person('c', 'Čeněk', 'Krápala', at('Horní Lhotka', '3', '1820', '1880')),
    e: person('e', 'Vendelín', 'Šlapetný', at('Bělokamen', '7', '1790', '1851')),
    f: person('f', 'Kryšpín', 'Šlapetný', at('Želví Samota', '1', '1821', '1890')),
    g: person('g', 'Bonifác', 'Krápala', at('Horní Lhotka', '5', '1998')),
};

interface Open { tiles?: 'ok' | 'offline'; consent?: boolean; still?: boolean }

/** The tree: 12 placed with a picture and a name, 3 only in its town, 7 placed without a picture, 1 nowhere, 5 with the living only. The tiles asked for are returned. */
async function open(page: Page, o: Open = {}): Promise<string[]> {
    const asked: string[] = [];
    await page.emulateMedia({ reducedMotion: o.still ? 'reduce' : 'no-preference' });
    await page.clock.install({ time: NOW });
    await page.route('**://tile.openstreetmap.org/**', route => {
        asked.push(route.request().url());
        return o.tiles === 'offline' ? route.abort() : route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(PNG, 'base64') });
    });
    if (o.consent !== false) await seedSetting(page, 'mapTiles', true);
    await openApp(page);
    await page.evaluate(async ({ persons, H12, B7, H3 }) => {
        const c = document.createElement('canvas');
        [c.width, c.height] = [600, 400];
        const x = c.getContext('2d')!;
        x.fillStyle = '#8a7650';
        x.fillRect(0, 0, 600, 400);
        x.fillStyle = '#e2cda3';
        x.fillRect(150, 160, 300, 200);
        const portrait = c.toDataURL('image/jpeg', 0.8);
        const S = window.Strom;
        await S.DataManager.importAsNewTree({
            persons, partnerships: {},
            houses: { [B7]: { location: { lat: 49.2, lng: 16.6, how: 'manual' } } },
            places: { 'horni lhotka': { lat: 49.951, lon: 15.803 } },
        } as never, 'Želvíř');
        S.DataManager.setHouseUserData(H12 as never, {
            name: 'U Želvířů', location: { lat: 49.95, lng: 15.8, how: 'manual' }, portrait, portraitSource: { by: 'user', from: { kind: 'own' }, credit: 'Village album', region: { x: 0, y: 0, w: 1, h: 1 } },
        } as never, 'seed');
        S.DataManager.createItemList({ kind: 'houses', name: 'To visit', items: [{ house: H3 as never, name: 'House 3' }, { house: H12 as never, name: 'House 12' }] });
        S.DataManager.createItemList({ kind: 'houses', name: 'Nothing yet' });
        S.UI.dismissUndoToast();
    }, { persons: PERSONS, H12, B7, H3 });
    return asked;
}

async function show(page: Page, ids: string[] = ALL, prefs: Record<string, unknown> = {}): Promise<void> {
    await page.evaluate(({ ids, prefs }) => window.Strom.UI.startSlideshow({
        source: { kind: 'houses', scope: 'given', title: 'Houses shown', ids }, items: ids.map(id => ({ id })),
        prefs: { advance: 'click', pace: 'medium', living: 'full', intro: false, details: ['whoLived', 'period', 'oldNumbers', 'bornHere', 'houseStory'], ...prefs },
    } as never), { ids, prefs });
    await expect(page.locator('body')).toHaveClass(/slideshow-mode/);
}

const number = (page: Page) => page.locator('.sst-slide:not(.is-out) .sst-house-number');
const stop = (page: Page) => page.locator('.sst-slide:not(.is-out) .sst-house-stop');
const map = (page: Page) => page.locator('.sst-map');

/** What of the stop runs over the edge of the screen. */
const outside = (page: Page) => page.evaluate(() =>
    [...document.querySelectorAll('.sst-slide:not(.is-out) .sst-text > *, .sst-slide:not(.is-out) .sst-house-picture')].flatMap(el => {
        const r = el.getBoundingClientRect();
        return r.width && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5) ? [el.className] : [];
    }));

test.describe('the slideshow of houses', () => {
    test('a mixed list goes through whole: placed, only in a town, without a picture, nowhere, without people', async ({ page }) => {
        const asked = await open(page);
        await show(page, ALL, { living: 'omit' });
        for (const [id, no] of [[H12, '12'], [H3, '3'], [B7, '7'], [S1, '1'], [L5, '5']] as const) {
            await expect(number(page), id).toContainText(no);
            await page.clock.runFor(5000);
            await expect(map(page)).not.toHaveClass(/is-flying/);
            expect(await outside(page), id).toEqual([]);
            if (id === H12) {
                await expect(stop(page).locator('.sst-family')).toHaveCount(2);
                await expect(stop(page).locator('.sst-house-picture')).toHaveClass(/is-in/);
                await expect(stop(page).locator('.sst-house-credit')).toHaveText('Village album');
                await expect(page.locator('.sst-map .is-tiles')).toHaveClass(/is-in/);
                await expect(page.locator('.sst-map-credit')).toContainText('OpenStreetMap');
            } else await expect(stop(page).locator('.sst-house-picture')).toHaveCount(0);
            if (id === S1) await expect(stop(page)).toHaveClass(/has-no-map is-bare/);
            // The living are left out: the house stands with its number and town alone.
            if (id === L5) {
                await expect(stop(page)).not.toContainText('Krápala');
            }
            await page.keyboard.press('ArrowRight');
        }
        await expect(page.locator('.sst-again')).toBeVisible();
        expect(asked.length).toBeGreaterThan(0);
    });

    test('a house known only by its town has no point on the map', async ({ page }) => {
        await open(page);
        await show(page, [H3, H12]);
        await page.clock.runFor(3000);
        await expect(page.locator('.sst-map .is-tiles .sst-map-dot')).toHaveCount(0);
        await page.keyboard.press('ArrowRight');
        await page.clock.runFor(4000);
        await expect(page.locator('.sst-map .is-tiles .sst-map-dot:not(.is-out)')).toHaveCount(1);
    });

    test('the text comes only when the map has arrived; a further step ends the flight', async ({ page }) => {
        await open(page);
        await show(page, [H12, B7, H3]);
        await page.clock.runFor(5000);
        await page.keyboard.press('ArrowRight');
        await page.clock.runFor(600);
        await expect(map(page)).toHaveClass(/is-flying/);
        const text = stop(page).locator('.sst-text');
        expect(await text.evaluate(el => Number(getComputedStyle(el.closest('.sst-slide')!).opacity))).toBeLessThan(0.05);
        await page.keyboard.press('ArrowRight');
        await page.clock.runFor(4000);
        await expect(number(page)).toContainText('3');
        await expect(map(page)).not.toHaveClass(/is-flying/);
    });

    test('a flight asks for the background of its end only, a place seen again for nothing (1225)', async ({ page }) => {
        const asked = await open(page);
        await show(page, [H12, B7]);
        await page.clock.runFor(5000);
        await expect(page.locator('.sst-map .is-tiles')).toHaveClass(/is-in/);
        const first = asked.length;
        await page.keyboard.press('ArrowRight');
        await page.clock.runFor(5000);
        await expect(number(page)).toContainText('7');
        await expect(map(page)).not.toHaveClass(/is-flying/);
        await expect(page.locator('.sst-map .is-tiles')).toHaveClass(/is-in/);
        // One screen of the background there, one here; nothing of the levels between.
        expect(new Set(asked.map(u => u.split('/')[3])).size).toBe(1);
        expect(asked.length).toBeLessThanOrEqual(first * 2 + 12);
        const both = asked.length;
        await page.keyboard.press('ArrowLeft');
        await page.clock.runFor(5000);
        await expect(number(page)).toContainText('12');
        await expect(page.locator('.sst-map .is-tiles')).toHaveClass(/is-in/);
        expect(asked.length).toBe(both);
    });

    test('without the internet the outlines stand for the background and the show goes on by itself', async ({ page }) => {
        await open(page, { tiles: 'offline' });
        await show(page, [H12, B7, S1], { advance: 'auto', pace: 'fast' });
        await page.clock.runFor(3000);
        await expect(page.locator('.sst-map .is-outlines')).toBeVisible();
        await expect(page.locator('.sst-map .is-tiles.is-in')).toHaveCount(0);
        for (let i = 0; i < 40 && !(await page.locator('.sst-again').count()); i++) await page.clock.runFor(1000);
        await expect(page.locator('.sst-again')).toBeVisible();
    });

    test('without the consent given in the Map nothing is asked for and nobody is asked', async ({ page }) => {
        const asked = await open(page, { consent: false });
        await show(page, [H12, B7]);
        await page.clock.runFor(4000);
        await page.keyboard.press('ArrowRight');
        await page.clock.runFor(4000);
        await expect(number(page)).toContainText('7');
        expect(asked).toEqual([]);
        await expect(page.locator('.sst-map .is-outlines')).toBeVisible();
    });

    test('with reduced motion the map does not fly', async ({ page }) => {
        await open(page, { still: true });
        await show(page, [H12, B7]);
        await page.clock.runFor(3000);
        await page.keyboard.press('ArrowRight');
        await expect(number(page)).toContainText('7');
        await expect(map(page)).not.toHaveClass(/is-flying/);
        await page.clock.runFor(1500);
        await expect(map(page)).not.toHaveClass(/is-flying/);
    });

    test('the end leaves the application as it was', async ({ page }) => {
        await open(page);
        await show(page, [H12]);
        await page.clock.runFor(1500);
        await page.keyboard.press('Escape');
        await expect(page.locator('body')).not.toHaveClass(/slideshow-(mode|houses)/);
        await expect(map(page)).toHaveCount(0);
    });
});

for (const [w, h] of [[1920, 1080], [390, 844], [844, 390], [1024, 768]] as const) {
    test(`a full stop keeps inside the screen at ${w}×${h}`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await open(page);
        await show(page, [H12, H3, S1]);
        for (let i = 0; i < 3; i++) {
            await page.clock.runFor(5000);
            expect(await outside(page)).toEqual([]);
            await page.keyboard.press('ArrowRight');
        }
    });
}

for (const [w, h] of [[1920, 1080], [1280, 720], [390, 844]] as const) {
    test(`a house's number is never cut, smaller first at ${w}×${h} (145 T38)`, async ({ page }) => {
        await page.setViewportSize({ width: w, height: h });
        await open(page);
        // A wide font, as on a computer without the app's own one.
        for (const wideFont of [false, true]) {
            if (wideFont) await page.addStyleTag({ content: '.sst-house-number { font-family: Verdana, "DejaVu Sans", sans-serif !important; }' });
            for (const [no, most] of [['čp. 12', 1], ['Kvítková 318', 1], ['Nábřeží Zvonkohrajských kvítkařů a bublinkovníků 1318/24', 2]] as const) {
                const data = await page.evaluate(no => {
                    const dm = window.Strom.DataManager;
                    const p = Object.values(dm.getData().persons).find(x => x.firstName === 'Vendelín')!;
                    dm.updatePerson(p.id, { birthAddress: no, deathAddress: no } as never);
                    return JSON.parse(JSON.stringify(dm.getData()));
                }, no);
                const house = collectHouses(data).find(x => x.ref.town === 'Bělokamen')!;
                await show(page, [house.id]);
                await page.clock.runFor(5000);
                await expect(number(page)).toContainText(no.split(' ').pop()!);
                const got = await number(page).evaluate(el => {
                    const css = getComputedStyle(el);
                    const whole = el.querySelector('.is-no') ?? el;
                    const range = document.createRange();
                    range.selectNodeContents(whole);
                    const tops = new Set([...range.getClientRects()].map(r => Math.round(r.top)));
                    return { lines: Math.round(el.offsetHeight / parseFloat(css.lineHeight)), numberLines: tops.size, wide: el.scrollWidth - el.clientWidth, cut: el.classList.contains('is-cut'), size: el.style.fontSize };
                });
                expect(got.lines, no).toBeLessThanOrEqual(most);
                expect(got, no).toMatchObject({ numberLines: 1, cut: false });
                expect(got.wide, no).toBeLessThanOrEqual(1);
                // A short number keeps its size.
                if (no === 'čp. 12') expect(got.size).toBe('');
                expect(await outside(page)).toEqual([]);
                await page.keyboard.press('Escape');
                await expect(page.locator('body')).not.toHaveClass(/slideshow-mode/);
            }
        }
    });
}

test.describe('where the slideshow of houses starts', () => {
    const dialog = (page: Page) => page.locator('#slideshow-dialog');

    test('the Houses window shows the houses its search left, a search with none says why', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showHousesWindow());
        const btn = page.locator('#houses-show');
        await page.locator('#houses-view').selectOption('all');
        await page.locator('#houses-filter').fill('Lhotka');
        await expect(btn).toHaveAttribute('aria-disabled', 'false');
        await page.clock.runFor(500);
        await btn.click();
        await expect(dialog(page)).toContainText('Houses shown');
        await expect(dialog(page)).toContainText('3 houses');
        await page.keyboard.press('Escape');
        await expect(btn).toBeFocused();
        await page.locator('#houses-filter').fill('qqq');
        await page.clock.runFor(500);
        await expect(btn).toHaveAttribute('aria-disabled', 'true');
        await expect(btn).toHaveAttribute('title', 'No house to show');
    });

    test('a list of houses: its button and its ⋯; an empty list says why', async ({ page }) => {
        await open(page);
        await page.evaluate(() => window.Strom.UI.showPersonLists());
        const lists = page.locator('#person-lists-modal');
        await lists.getByText('To visit').first().click();
        const btn = lists.locator('.pl-show');
        await expect(btn).toHaveClass(/secondary/);
        await btn.click();
        await expect(dialog(page)).toContainText('To visit');
        await expect(dialog(page)).toContainText('2 houses');
        await page.keyboard.press('Escape');
        await expect(btn).toBeFocused();
        await lists.locator('.pl-acts [data-act="menu-detail"]').click();
        await page.locator('.pl-menu [data-run="play"]').click();
        await expect(dialog(page)).toContainText('2 houses');
        await page.keyboard.press('Escape');
        await lists.getByText('Nothing yet').first().click();
        await expect(lists.locator('.pl-show')).toHaveAttribute('aria-disabled', 'true');
        await expect(lists.locator('.pl-show')).toHaveAttribute('title', 'The list has no house');
    });

    test('the Table: the selected houses from the status line and from the menu, in its order; one house has no button', async ({ page }) => {
        await open(page);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.locator('#bb-view-table:visible, #view-mode-table:visible').first().click();
        const tv = (sel: string) => page.locator(`#table-container ${sel}`);
        await tv('.tv-rowtype [data-rowtype="houses"]').click();
        const cell = (n: number) => tv('.tv-body .tv-row[data-key^="h:"]').nth(n).locator('.tv-cell').nth(2);
        await cell(0).click();
        await expect(tv('[data-sel="show"]')).toBeHidden();
        await cell(2).click({ modifiers: ['Shift'] });
        const keys = await tv('.tv-body .tv-row[aria-selected="true"]').evaluateAll(rows => rows.map(r => (r as HTMLElement).dataset.key!.slice(2)));
        expect(keys).toHaveLength(3);
        await tv('[data-sel="show"]').click();
        await expect(dialog(page)).toContainText('Houses selected');
        await expect(dialog(page)).toContainText('3 houses');
        await dialog(page).getByRole('button', { name: 'Start' }).click();
        await expect(page.locator('body')).toHaveClass(/slideshow-houses/);
        await page.keyboard.press('Escape');
        await cell(1).click({ button: 'right' });
        await page.locator('.tv-menu .tv-menu-item', { hasText: 'Slideshow (3)' }).click();
        await expect(dialog(page)).toContainText('Houses selected');
    });

    for (const width of [1440, 1024, 390]) {
        test(`the Houses window keeps its controls beside the new button at ${width}`, async ({ page }) => {
            await page.setViewportSize({ width, height: 860 });
            await open(page);
            await page.evaluate(() => window.Strom.UI.showHousesWindow());
            await expect(page.locator('#houses-show')).toBeVisible();
            const bad = await page.evaluate(() => {
                const bar = document.querySelector<HTMLElement>('.houses-bar')!, edge = bar.getBoundingClientRect();
                const shown = [...bar.children].map(e => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width && r.height);
                const out = shown.filter(({ r }) => r.right > edge.right + 0.5 || r.left < edge.left - 0.5).map(({ e }) => `${e.className} out`);
                shown.forEach(({ e, r }, i) => { for (const { e: f, r: q } of shown.slice(i + 1)) if (r.right > q.left + 1 && q.right > r.left + 1 && r.bottom > q.top + 1 && q.bottom > r.top + 1) out.push(`${e.className} over ${f.className}`); });
                return out.concat(bar.scrollWidth > bar.clientWidth ? ['the bar scrolls'] : []);
            });
            expect(bad).toEqual([]);
        });
    }

    test('the living of the houses have their choice in the dialog', async ({ page }) => {
        await open(page);
        await page.evaluate(id => window.Strom.UI.showSlideshowDialog({ source: { kind: 'houses', scope: 'given', ids: [id], title: 'x' }, from: 'houses' } as never), L5);
        await expect(dialog(page)).toContainText('Living people: show everything');
        await dialog(page).locator('[data-key="more"]').click();
        await expect(dialog(page).getByText('Name and photo only')).toBeVisible();
    });
});
