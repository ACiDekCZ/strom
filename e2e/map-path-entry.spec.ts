import { test, expect, Page } from '@playwright/test';
import { stubTiles, seedPathTree, setYear, pathEntry } from './map-path-fixture.js';

/**
 * Spec 145 T19 §1, §2, §8: the path to a person found outside Over time (the
 * entry under Over time, a place's bubble), the whole path in full colours at
 * the end of the bar (fading only while playing or before the end, "To the
 * end ›"), and Over time without the status bar (its notes a line of the
 * time bar, the ancestors' places without a location in the legend's foot).
 */

/** The opacities of the path's lines as drawn. */
function lineOpacities(page: Page): Promise<number[]> {
    return page.locator('path.map-path-line').evaluateAll(els => els.map(e => Number(e.getAttribute('opacity'))));
}

async function pick(page: Page, query: string, name: RegExp): Promise<void> {
    const picker = page.locator('.map-path-picker');
    await expect(picker).toBeVisible();
    await picker.locator('.path-picker-input').fill(query);
    await picker.locator('.path-picker-row', { hasText: name }).click();
    await expect(picker).toHaveCount(0);
}

test('outside Over time the entry under its button chooses a person: Over time on, the bar at its end, the whole path in full colours, no status bar', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false });

    // Outside Over time: the status bar shows, the entry stands under the Over time button.
    await expect(page.locator('#map-timebar')).toBeHidden();
    await expect(page.locator('#map-status')).toBeVisible();
    const entry = page.locator('.map-controls .map-path-entry');
    await expect(entry).toBeVisible();
    await expect(entry).toHaveText('◎Path to a person…');
    const toggle = await page.locator('.map-time-toggle').boundingBox();
    const eb = (await entry.boundingBox())!;
    expect(eb.y).toBeGreaterThan(toggle!.y + toggle!.height - 1);
    expect(Math.round(eb.x + eb.width)).toBe(Math.round(toggle!.x + toggle!.width));

    // The choice opens under the entry, its right edge with the column's.
    await entry.click();
    await expect(entry).toHaveAttribute('aria-expanded', 'true');
    const pb = (await page.locator('.map-path-picker').boundingBox())!;
    const cb = (await page.locator('.map-controls').boundingBox())!;
    expect(pb.y).toBeGreaterThan(eb.y + eb.height);
    expect(Math.abs(pb.x + pb.width - (cb.x + cb.width))).toBeLessThanOrEqual(1);
    await pick(page, 'Quillfen', /Tamsin/);

    // Over time is on, the bar at its end, the chip in place of the entry.
    await expect(page.locator('.map-time-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Tamsin Quillfen/);
    await expect(entry).toBeHidden();
    const range = page.locator('.map-time-range');
    await expect(range).toHaveAttribute('max', '1950');
    await expect(range).toHaveValue('1950');
    await expect(page.locator('.map-path-target')).toHaveClass(/is-reached/);
    // Full colours: every line opaque, no fresh point.
    await expect(page.locator('path.map-path-line')).toHaveCount(6);
    await expect.poll(async () => [...new Set(await lineOpacities(page))]).toEqual([1]);
    await expect(page.locator('.map-path-point.is-fresh')).toHaveCount(0);
    // No "To the end ›" at the end.
    await expect(page.locator('.map-time-caption [data-act="end"]')).toHaveCount(0);

    // Over time has no status bar: the time bar stands at the bottom of the map.
    await expect(page.locator('#map-container')).toHaveClass(/is-time/);
    await expect(page.locator('#map-status')).toBeHidden();
    const map = (await page.locator('#map-container').boundingBox())!;
    const bar = (await page.locator('#map-timebar').boundingBox())!;
    expect(Math.round(map.y + map.height - (bar.y + bar.height))).toBe(16);

    // Over time off: the status bar comes back, and the entry with it.
    await page.locator('.map-time-toggle').click();
    await expect(page.locator('#map-container')).not.toHaveClass(/is-time/);
    await expect(page.locator('#map-status')).toBeVisible();
    await expect(entry).toBeVisible();
});

test('moved before the end the path fades and the caption offers "To the end ›"; at the end, and after Play ends, full colours again', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
    await stubTiles(page);
    await seedPathTree(page);
    await pathEntry(page).click();
    await pick(page, 'Quillfen', /Tamsin/);
    const caption = page.locator('.map-time-caption');

    // By hand before the end: the lines fade by age, the caption offers the way to the end.
    await setYear(page, 1925);
    await expect(page.locator('.map-time-year')).toHaveText('1925');
    await expect.poll(async () => Math.min(...await lineOpacities(page))).toBeLessThan(1);
    const toEnd = caption.getByRole('button', { name: 'To the end ›' });
    await expect(toEnd).toBeVisible();
    await toEnd.click();
    await expect(page.locator('.map-time-year')).toHaveText('1950');
    await expect(toEnd).toHaveCount(0);
    await expect.poll(async () => [...new Set(await lineOpacities(page))]).toEqual([1]);

    // Play from the end replays from the beginning, fading while it plays, and ends in full colours.
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1000);
    await page.locator('.map-time-play').click();
    await expect(page.locator('.map-time-play')).toHaveAttribute('aria-label', 'Pause');
    await page.clock.runFor(3000);
    await expect(page.locator('.map-time-year')).not.toHaveText('1950');
    // Playing: no "To the end ›".
    await expect(toEnd).toHaveCount(0);
    await page.clock.runFor(24_000);
    await expect(page.locator('.map-time-play')).toHaveAttribute('aria-label', 'Play');
    await expect(page.locator('.map-time-year')).toHaveText('1950');
    await expect.poll(async () => [...new Set(await lineOpacities(page))]).toEqual([1]);
    await expect(page.locator('.map-path-point.is-fresh')).toHaveCount(0);

    // Paused before the end: the way to the end is offered.
    await page.locator('.map-time-play').click();
    await page.clock.runFor(2000);
    await page.locator('.map-time-play').click();
    await expect(page.locator('.map-time-play')).toHaveAttribute('aria-label', 'Play');
    await expect(toEnd).toBeVisible();
});

test('a place\'s bubble outside Over time: a person\'s row unfolds "◎ Path to this person", which shows the path', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false });
    await page.evaluate(() => window.Strom.UI.showMapPlace('zeta'));
    const popup = page.locator('.map-popup');
    await expect(popup).toBeVisible();
    const tamsin = popup.locator('.map-popup-person--row', { hasText: 'Tamsin Quillfen' });
    await expect(tamsin).toHaveAttribute('aria-expanded', 'false');
    await expect(tamsin).toContainText('* 1950');
    await tamsin.click();
    const acts = popup.locator('.map-popup-person-acts');
    await expect(acts.getByRole('button')).toHaveText(['Person page ›', 'Show in tree ›', '◎ Path to this person']);
    await acts.getByRole('button', { name: '◎ Path to this person' }).click();
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Tamsin Quillfen/);
    await expect(page.locator('.map-time-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map-time-range')).toHaveValue('1950');
    await expect(page.locator('#map-status')).toBeHidden();
});

test('"Show in tree ›" of a person\'s row in a place\'s bubble goes to the person in the family view (spec 145 T19)', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false });
    await page.evaluate(() => window.Strom.UI.showMapPlace('zeta'));
    const popup = page.locator('.map-popup');
    await popup.locator('.map-popup-person--row', { hasText: 'Tamsin Quillfen' }).click();
    await popup.locator('.map-popup-person-acts').getByRole('button', { name: 'Show in tree ›' }).click();
    await expect.poll(() => page.evaluate(() => window.Strom.TreeRenderer.getViewMode())).toBe('family');
    const focus = await page.evaluate(() => {
        const id = window.Strom.TreeRenderer.getFocusPersonId?.();
        return id ? window.Strom.DataManager.getPerson(id)?.firstName : null;
    });
    expect(focus).toBe('Tamsin');
});

test('a tree with no ancestor on the map has no entry', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false });
    await expect(pathEntry(page)).toBeVisible();
    // Only Tamsin's and Bram's place keep a location: nobody's parent is on the map.
    await page.evaluate(() => {
        window.Strom.DataManager.getData().places = { zeta: { lat: 50.0, lon: 14.0 } };
        window.Strom.TreeRenderer.render();
    });
    await expect(page.locator('.map-marker').first()).toBeVisible();
    await expect(page.locator('.map-path-entry')).toBeHidden();
    await expect(page.locator('.map-path-entry-btn')).toBeHidden();
});

test('Over time\'s notes are the time bar\'s first line: without Births "Turn on Births"; the ancestors\' places without a location in the legend\'s foot', async ({ page }) => {
    await stubTiles(page);
    // Maelis is born in Omicron, a place without a location; Tamsin's death keeps a point without Births.
    await seedPathTree(page, {
        tamsin: { firstName: 'Tamsin', lastName: 'Quillfen', gender: 'female', birthDate: '1950', birthPlace: 'Zeta', deathDate: '2010', deathPlace: 'Eta', parents: ['orrin', 'maelis'] },
        maelis: { firstName: 'Maelis', lastName: 'Ostrowbek', gender: 'female', birthDate: '1922', birthPlace: 'Omicron' },
    });
    const note = page.locator('#map-timebar .map-time-note');
    await expect(page.locator('#map-status')).toBeHidden();

    // Births off: the family path is gone, the bar says why and turns them back on.
    await page.locator('.map-kind[data-kind="birth"]').click();
    await expect(note).toBeVisible();
    await expect(note).toContainText('The family path shows only with Births.');
    await note.getByRole('button', { name: 'Turn on Births' }).click();
    await expect(page.locator('.map-kind[data-kind="birth"]')).toHaveAttribute('aria-pressed', 'true');
    await expect(note).toBeHidden();

    // With the path the ancestors' place without a location is the legend's.
    await pathEntry(page).click();
    await pick(page, 'Quillfen', /Tamsin/);
    const foot = page.locator('.map-lines-legend .map-lines-noloc');
    await expect(foot).toHaveText('1 place of the ancestors without a location. Places ›');
    await expect(note).toBeHidden();
    await expect(page.locator('#map-status')).toBeHidden();
    await foot.getByRole('button', { name: 'Places ›' }).click();
    await expect(page.locator('#places-modal')).toBeVisible();
});

for (const [width, height] of [[1440, 900], [1024, 768], [390, 844], [844, 390]] as const) {
    test.describe(`German at ${width} × ${height}`, () => {
        test.use(width <= 844 && (width === 390 || height === 390)
            ? { viewport: { width, height }, hasTouch: true, isMobile: true }
            : { viewport: { width, height } });

        for (const scheme of ['light', 'dark'] as const) {
            test(`${scheme}: the entry and the time bar's note fit and overlap nothing`, async ({ page }) => {
                await page.emulateMedia({ colorScheme: scheme });
                await stubTiles(page);
                await seedPathTree(page, {
                    tamsin: { firstName: 'Tamsin', lastName: 'Quillfen', gender: 'female', birthDate: '1950', birthPlace: 'Zeta', deathDate: '2010', deathPlace: 'Eta', parents: ['orrin', 'maelis'] },
                }, { timeOn: false });
                await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
                const entry = pathEntry(page);
                await expect(entry).toBeVisible();
                await expect(entry).toContainText('Weg');
                const fits = (sel: string) => page.locator(sel).evaluate(el => el.scrollWidth <= el.clientWidth + 1);
                const overlap = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
                    a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1;
                const eb = (await entry.boundingBox())!;
                expect(eb.x).toBeGreaterThanOrEqual(0);
                expect(eb.x + eb.width).toBeLessThanOrEqual(width);
                for (const sel of ['.map-zoom-in', '.map-time-toggle', '.map-kinds-btn:visible, .map-kinds:visible']) {
                    const other = page.locator(sel).first();
                    if (await other.isVisible()) expect(overlap(eb, (await other.boundingBox())!)).toBe(false);
                }
                expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

                // Over time with a note (Births off, a death keeps a point): the note fits the bar, the bar the map.
                await page.evaluate(() => window.Strom.UI.toggleMapTime());
                await page.evaluate(() => window.Strom.UI.toggleMapKind('birth' as never));
                const note = page.locator('#map-timebar .map-time-note');
                await expect(note).toContainText('Geburten einschalten');
                expect(await fits('#map-timebar .map-time-note')).toBe(true);
                const nb = (await note.boundingBox())!;
                expect(nb.x + nb.width).toBeLessThanOrEqual(width);
                expect(await fits('#map-timebar')).toBe(true);
                await page.screenshot({ path: `test-results/1216a-entry-de-${width}-${scheme}.png` });
            });
        }
    });
}
