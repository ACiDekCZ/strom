import { test, expect, Page } from '@playwright/test';
import { stubTiles, seedPathTree, setYear, choosePerson, pathEntry } from './map-path-fixture.js';

/**
 * The ancestors' path to one person on the map (Migration over time with a
 * chosen person): the entry "Path to a person…" under Over time, the choice of the
 * person, the chip in the scope's place, the coloured lines, the target and
 * the bar's range. Tiles are stubbed and coordinates set directly on the tree,
 * so nothing reaches OpenStreetMap or a geocoder.
 */

test('a person chosen from the entry draws the coloured path, the chip replaces the scope and the bar runs from the first ancestor to the target', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);

    await expect(page.locator('.map-path-btn')).toHaveCount(0);
    await expect(pathEntry(page)).toBeVisible();
    await expect(page.locator('.map-path-chip')).toBeHidden();
    await choosePerson(page, 'Quillfen', /Tamsin/);

    // The chip with the person's name stands where the scope stood; the entry is gone.
    const chip = page.locator('.map-path-chip');
    await expect(chip).toBeVisible();
    await expect(chip.locator('.map-path-chip-name')).toHaveText(/Tamsin Quillfen/);
    await expect(page.locator('.map-scope')).toBeHidden();
    await expect(page.locator('.map-path-entry')).toBeHidden();

    // The bar spans the first ancestor's year to the target's and stands at its end (the whole path, R3).
    const range = page.locator('.map-time-range');
    await expect(range).toHaveAttribute('min', '1860');
    await expect(range).toHaveAttribute('max', '1950');
    await expect(page.locator('.map-time-year')).toHaveText('1950');
    await setYear(page, 1860);

    // Before the end: the target is a faint dashed ring with its label.
    const target = page.locator('.map-path-target');
    await expect(target).toHaveCount(1);
    await expect(target).not.toHaveClass(/is-reached/);
    await expect(target.locator('.map-path-target-ring')).toHaveCSS('border-top-style', 'dashed');

    // At the end every line is drawn: the trunk and the great-grandparents' quarters in their colours, each on a casing.
    await setYear(page, 1950);
    await expect(target).toHaveClass(/is-reached/);
    await expect(target.locator('.map-path-target-ring')).toHaveCSS('border-top-style', 'solid');
    const lines = page.locator('path.map-path-line');
    await expect(lines).toHaveCount(6);
    await expect(page.locator('path.map-path-line[data-cls="trunk"]')).toHaveCount(4);
    await expect(page.locator('path.map-path-line[data-cls="q0"]')).toHaveAttribute('stroke', 'var(--line-q0)');
    await expect(page.locator('path.map-path-line[data-cls="q1"]')).toHaveAttribute('stroke', 'var(--line-q1)');
    await expect(page.locator('.map-path-casing path')).toHaveCount(6);
    await expect(page.locator('.map-lines line')).toHaveCount(0);

    // The ancestors' points: each place of the path is one point (Zeta is the target's).
    await expect(page.locator('.map-path-point')).toHaveCount(6);
    await expect(page.locator('.map-path-point[data-key="lambda"]')).toHaveAttribute('data-classes', 'q0');

    // The ×: the scope and the ordinary migration lines come back.
    await chip.locator('.map-path-chip-clear').click();
    await expect(chip).toBeHidden();
    await expect(page.locator('.map-scope')).toBeVisible();
    await expect(pathEntry(page)).toBeVisible();
    await expect(page.locator('path.map-path-line')).toHaveCount(0);
    await expect(page.locator('.map-path-target')).toHaveCount(0);
});

test('the choice greys out a person without ancestors on the map and says how many each one has', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);

    await pathEntry(page).click();
    const picker = page.locator('.map-path-picker');
    await expect(picker).toBeVisible();
    await expect(picker.locator('.path-picker-input')).toBeFocused();

    await picker.locator('.path-picker-input').fill('Pellwick');
    const bram = picker.locator('.path-picker-row', { hasText: /Bram/ });
    await expect(bram).toHaveAttribute('aria-disabled', 'true');
    await expect(bram).toContainText('ancestors have no places on the map yet');
    await bram.click({ force: true });
    await expect(picker).toBeVisible();
    await expect(page.locator('.map-path-chip')).toBeHidden();

    await picker.locator('.path-picker-input').fill('Tamsin');
    const tamsin = picker.locator('.path-picker-row', { hasText: /Tamsin/ });
    await expect(tamsin).toHaveAttribute('aria-disabled', 'false');
    await expect(tamsin).toContainText('6 ancestors on the map');

    // Escape closes the choice and leaves the map as it was.
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(page.locator('#map-timebar')).toBeVisible();
    await expect(page.locator('.map-scope')).toBeVisible();
});

test('a target without a place ends the path at its parents and says so; a target without ancestors on the map offers another person', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);

    await choosePerson(page, 'Yarrowby', /Elowen/);
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Elowen Yarrowby/);
    await setYear(page, 1930);
    await expect(page.locator('.map-path-target')).toHaveCount(0);
    await expect(page.locator('.map-time-caption')).toContainText('Elowen Yarrowby has no place on the map.');

    // A person whose ancestors have no place (set from another window's state, say): no lines, the slider off, another person offered.
    await page.evaluate(() => window.Strom.UI.setMapPathTarget('bram' as never));
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Bram Pellwick/);
    await expect(page.locator('path.map-path-line')).toHaveCount(0);
    await expect(page.locator('.map-time-range')).toBeDisabled();
    const caption = page.locator('.map-time-caption');
    await expect(caption).toContainText('No ancestor has a place on the map yet.');
    await caption.getByRole('button', { name: 'Choose another person' }).click();
    await expect(page.locator('.map-path-picker')).toBeVisible();
});

test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('the choice is a bottom sheet and the entry "◎ Path" follows Kinds at the top', async ({ page }) => {
        await stubTiles(page);
        await seedPathTree(page);

        const btn = page.locator('.map-path-entry-btn');
        await expect(btn).toBeVisible();
        await expect(btn).toHaveText('◎Path');
        await expect(page.locator('.map-controls .map-path-entry')).toBeHidden();
        const kinds = await page.locator('.map-kinds-btn').boundingBox();
        const box = await btn.boundingBox();
        expect(box!.height).toBeGreaterThanOrEqual(44);
        // After Kinds in the top corner's row (it wraps below when the scope and Kinds fill the width).
        expect(box!.y).toBeGreaterThanOrEqual(kinds!.y - 1);
        if (box!.y < kinds!.y + kinds!.height) expect(box!.x).toBeGreaterThan(kinds!.x);
        expect(box!.x + box!.width).toBeLessThanOrEqual(390);

        await btn.click();
        const picker = page.locator('.map-path-picker');
        await expect(picker).toHaveClass(/map-path-picker--sheet/);
        const sheet = await picker.boundingBox();
        expect(sheet!.x).toBeLessThanOrEqual(1);
        expect(Math.round(sheet!.x + sheet!.width)).toBeGreaterThanOrEqual(389);

        await picker.locator('.path-picker-input').fill('Tamsin');
        await picker.locator('.path-picker-row', { hasText: /Tamsin/ }).click();
        const chip = page.locator('.map-path-chip');
        await expect(chip).toBeVisible();
        const chipBox = await chip.boundingBox();
        expect(chipBox!.x + chipBox!.width).toBeLessThanOrEqual(390);
        const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollW).toBeLessThanOrEqual(390);
    });
});

/** Freeze the page's clock (installed before the app loaded): from here on time moves only by runFor. */
async function pauseClock(page: Page): Promise<void> {
    const now = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(now + 1000);
}

test('Play runs the path by its 24 s schedule, says what came onto the map, stops at the target and starts again from the beginning; the slider pauses it', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await setYear(page, 1860);
    await pauseClock(page);

    const year = page.locator('.map-time-year');
    const play = page.locator('.map-time-play');
    const caption = page.locator('.map-time-caption');
    await expect(year).toHaveText('1860');
    await expect(caption).toHaveAttribute('aria-live', 'polite');
    await expect(caption).toContainText('1860 · Ansel Quillfen · Lambda');

    // 1860 → 1950 with seven years in which someone came (weight 5) and 84 empty ones (weight 1):
    // 1860 lasts ≈1008 ms, an empty year ≈202 ms, so after 2 s the bar stands at 1865.
    await play.click();
    await expect(play).toHaveAttribute('aria-label', 'Pause');
    await page.clock.runFor(2000);
    await expect(year).toHaveText('1865');
    await expect(caption).toContainText('1865 · Ivar Zandmeer · Mu');
    await expect(page.locator('.map-time-range')).toHaveAttribute('aria-valuetext', '1865 · Ivar Zandmeer · Mu');

    // The whole range takes 24 s: it ends at the target's year, stops and shows the target reached.
    await page.clock.runFor(24000);
    await expect(year).toHaveText('1950');
    await expect(play).toHaveAttribute('aria-label', 'Play');
    await expect(page.locator('.map-path-target')).toHaveClass(/is-reached/);
    await expect(caption.locator('.map-time-added')).toHaveClass(/is-target/);
    await expect(caption).toContainText('1950 · Tamsin Quillfen · Eta → Zeta');
    await page.clock.runFor(2000);
    await expect(year).toHaveText('1950');

    // Play again: from the beginning.
    await play.click();
    await expect(year).toHaveText('1860');
    await page.clock.runFor(1500);
    await expect(year).not.toHaveText('1860');

    // Moving the slider pauses at the chosen year.
    await setYear(page, 1900);
    await expect(play).toHaveAttribute('aria-label', 'Play');
    await page.clock.runFor(3000);
    await expect(year).toHaveText('1900');
    await expect(page.locator('.map-time-range')).toHaveAttribute('aria-valuetext', '1900 · 1893 · Ysolde Zandmeer · Mu → Kappa');
});

for (const lang of ['cs', 'de'] as const) {
    test(`Play and Pause keep the button's width and the slider's place (${lang})`, async ({ page }) => {
        await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
        await stubTiles(page);
        await seedPathTree(page);
        await choosePerson(page, 'Quillfen', /Tamsin/);
        await pauseClock(page);
        await page.evaluate((l) => window.Strom.UI.setLanguage(l as never), lang);

        const play = page.locator('.map-time-play');
        const range = page.locator('.map-time-range');
        const measure = async () => ({
            width: await play.evaluate(el => el.getBoundingClientRect().width),
            left: await range.evaluate(el => el.getBoundingClientRect().left),
        });
        // Play and pause once, so the button carries the language's words.
        await play.click();
        await play.click();
        await expect(play.locator('.map-time-play-word:not([data-off])')).toHaveText(lang === 'cs' ? 'Přehrát' : 'Abspielen');
        const paused = await measure();
        await play.click();
        await expect(play.locator('.map-time-play-word:not([data-off])')).toHaveText(lang === 'cs' ? 'Pozastavit' : 'Pause');
        const playing = await measure();
        expect(playing.width).toBe(paused.width);
        expect(playing.left).toBe(paused.left);
        await play.click();
        expect(await measure()).toEqual(paused);
    });
}

test('the marks above the slider jump to a line\'s earliest ancestor and to the target; keys move the year and the space bar plays and pauses', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await pauseClock(page);
    const year = page.locator('.map-time-year');
    const range = page.locator('.map-time-range');
    const play = page.locator('.map-time-play');

    // Two known quarters (the mother's parents are unknown) and the target.
    const marks = page.locator('.map-timebar-mark');
    await expect(marks).toHaveCount(3);
    const q0 = page.locator('.map-timebar-mark[data-mark="q0"]');
    const q1 = page.locator('.map-timebar-mark[data-mark="q1"]');
    const goal = page.locator('.map-timebar-mark[data-mark="target"]');
    await expect(q0).toHaveAttribute('title', 'Quillfen: earliest ancestor 1860');
    await expect(q1).toHaveAttribute('aria-label', 'Zandmeer: earliest ancestor 1865');
    await expect(goal).toHaveAttribute('title', '◎ Tamsin Quillfen · 1950');
    const [b0, b1, bg, br] = await Promise.all([q0.boundingBox(), q1.boundingBox(), goal.boundingBox(), range.boundingBox()]);
    expect(b0!.x).toBeLessThan(b1!.x);
    expect(b1!.x).toBeLessThan(bg!.x);
    expect(b0!.y + b0!.height).toBeLessThanOrEqual(br!.y + br!.height / 2);
    // The marks follow the thumb's travel: the first over the start, the target over the end.
    expect(Math.abs(b0!.x + b0!.width / 2 - (br!.x + 8))).toBeLessThanOrEqual(2);
    expect(Math.abs(bg!.x + bg!.width / 2 - (br!.x + br!.width - 8))).toBeLessThanOrEqual(2);

    // A mark pauses the playback and jumps.
    await play.click();
    await page.clock.runFor(500);
    await q1.click();
    await expect(play).toHaveAttribute('aria-label', 'Play');
    await expect(year).toHaveText('1865');
    await goal.focus();
    await page.keyboard.press('Enter');
    await expect(year).toHaveText('1950');

    // Keys on the slider.
    await range.focus();
    await page.keyboard.press('Home');
    await expect(year).toHaveText('1860');
    await page.keyboard.press('PageUp');
    await expect(year).toHaveText('1870');
    await page.keyboard.press('ArrowRight');
    await expect(year).toHaveText('1871');
    await page.keyboard.press('PageDown');
    await expect(year).toHaveText('1861');
    await page.keyboard.press('ArrowLeft');
    await expect(year).toHaveText('1860');
    await page.keyboard.press('End');
    await expect(year).toHaveText('1950');
    await page.keyboard.press('Home');

    // The space bar on the map plays and pauses: on the slider and with nothing focused.
    await page.keyboard.press(' ');
    await expect(play).toHaveAttribute('aria-label', 'Pause');
    await page.keyboard.press(' ');
    await expect(play).toHaveAttribute('aria-label', 'Play');
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press(' ');
    await expect(play).toHaveAttribute('aria-label', 'Pause');
    await page.keyboard.press(' ');
    await expect(play).toHaveAttribute('aria-label', 'Play');

    // Escape lets a pinned line go.
    await page.evaluate(() => { window.Strom.UI.mapLineFocus = 1; window.Strom.UI.refreshMapPath(); });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();
});

test('without a chosen person Play keeps its pace of a year every 120 ms and the bar has no marks or caption', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-06-15T10:00:00Z') });
    await stubTiles(page);
    await seedPathTree(page);
    await pauseClock(page);
    await expect(page.locator('.map-timebar-marks')).toBeHidden();
    await expect(page.locator('.map-time-caption')).toBeHidden();
    const year = page.locator('.map-time-year');
    const start = Number(await year.textContent());
    await page.locator('.map-time-play').click();
    await page.clock.runFor(1210);
    await expect(year).toHaveText(String(start + 10));
});

test.describe('the bar on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('with the path: ▶ alone at 44 px, the slider and the year in one row, what came onto the map under the slider', async ({ page }) => {
        await stubTiles(page);
        await seedPathTree(page);
        await page.evaluate(() => window.Strom.UI.setMapPathTarget('tamsin' as never));
        const play = page.locator('.map-time-play');
        const p = (await play.boundingBox())!;
        expect(Math.round(p.width)).toBe(44);
        expect(Math.round(p.height)).toBeGreaterThanOrEqual(44);
        await expect(play.locator('.map-time-play-text')).toBeHidden();
        const r = (await page.locator('.map-time-range').boundingBox())!;
        const y = (await page.locator('.map-time-year').boundingBox())!;
        const cap = page.locator('.map-time-caption');
        await expect(cap).toBeVisible();
        const c = (await cap.boundingBox())!;
        expect(r.x).toBeGreaterThan(p.x + p.width - 1);
        expect(y.x).toBeGreaterThan(r.x + r.width - 1);
        expect(c.y).toBeGreaterThanOrEqual(r.y + r.height - 1);
        await expect(page.locator('.map-timebar-mark')).toHaveCount(3);
        const mark = (await page.locator('.map-timebar-mark').first().boundingBox())!;
        expect(Math.round(mark.width)).toBe(10);
        const fits = await page.locator('#map-timebar').evaluate(el => el.scrollWidth <= el.clientWidth);
        expect(fits).toBe(true);
        // The unfolded legend is not a phone's (its chip and sheet come of their own).
        await expect(page.locator('.map-lines-legend')).toBeHidden();
    });
});

test.describe('the bar on a phone held sideways', () => {
    test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

    test('one row: ▶, the slider, the year; no caption line', async ({ page }) => {
        await stubTiles(page);
        await seedPathTree(page);
        await page.evaluate(() => window.Strom.UI.setMapPathTarget('tamsin' as never));
        const boxes = await Promise.all(['.map-time-play', '.map-time-range', '.map-time-year']
            .map(sel => page.locator(sel).boundingBox()));
        const mids = boxes.map(b => b!.y + b!.height / 2);
        for (const m of mids) expect(Math.abs(m - mids[0])).toBeLessThanOrEqual(4);
        await expect(page.locator('.map-time-caption')).toBeHidden();
        // At the end of the path (spec 145 T19 §2): the target's year.
        await expect(page.locator('.map-time-range')).toHaveAttribute('aria-valuetext', /^1950 · Tamsin Quillfen/);
        await expect(page.locator('.map-lines-legend')).toBeHidden();
    });
});

test('the legend lists the quarters with an unknown grandparent and the eighths, folds into its chip, pins a line and draws without line colours', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await setYear(page, 1950);

    // Right, under the column of controls (+ 12), as wide as 1280 px allows (320), down to the time bar at most.
    const legend = page.locator('.map-lines-legend');
    await expect(legend).toBeVisible();
    await expect(legend.locator('.map-lines-title')).toHaveText('Family lines');
    const lb = (await legend.boundingBox())!;
    const cb = (await page.locator('.map-controls').boundingBox())!;
    const tb = (await page.locator('#map-timebar').boundingBox())!;
    expect(Math.round(lb.width)).toBe(320);
    expect(Math.abs(lb.y - (cb.y + cb.height + 12))).toBeLessThanOrEqual(1);
    expect(Math.abs(lb.x + lb.width - (cb.x + cb.width))).toBeLessThanOrEqual(1);
    expect(lb.y + lb.height).toBeLessThanOrEqual(tb.y);

    // Quarters: the two known grandparents' lines, the other two unknown, the trunk last.
    const rows = legend.locator('button.map-lines-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText('Quillfen');
    await expect(rows.nth(0)).toContainText("father's father");
    await expect(rows.nth(1)).toContainText('Zandmeer');
    await expect(rows.nth(1)).toContainText("father's mother");
    const unknown = legend.locator('.map-lines-row.is-unknown');
    await expect(unknown).toHaveText(["mother's father – unknown", "mother's mother – unknown"]);
    await expect(unknown.first().locator('.map-lines-swatch')).toHaveCSS('border-top-style', 'dashed');
    await expect(legend.locator('.map-lines-row').last()).toHaveText('Trunk: parents and grandparents');

    // Eighths (two are known): a heading per quarter, "1 · Quillfen" and "3 · Zandmeer", the lines coloured by their eighth.
    const eighths = legend.getByRole('button', { name: 'Eighths' });
    await expect(eighths).not.toHaveAttribute('aria-disabled', 'true');
    await eighths.click();
    await expect(legend.getByRole('button', { name: 'Eighths' })).toHaveAttribute('aria-pressed', 'true');
    await expect(legend.locator('.map-lines-group')).toHaveCount(4);
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.map-lines-name')).toHaveText('1 · Quillfen');
    await expect(rows.nth(1).locator('.map-lines-name')).toHaveText('3 · Zandmeer');
    // An eighth's row: the count under the name, its relation only in the title and the label.
    await expect(rows.nth(0).locator('.map-lines-sub')).toHaveText('1 ancestor');
    await expect(rows.nth(0)).toHaveAttribute('title', "father's father's father");
    await expect(rows.nth(0)).toHaveAttribute('aria-label', "1 · Quillfen · father's father's father · 1 ancestor");
    await expect(legend.locator('.map-lines-row.is-unknown').first()).toHaveText("2 · father's father's mother – unknown");
    await expect(page.locator('path.map-path-line[data-cls="e0"]')).toHaveCount(1);
    await expect(page.locator('path.map-path-line[data-cls="e2"]')).toHaveCount(1);
    await legend.getByRole('button', { name: 'Quarters' }).click();
    await expect(page.locator('path.map-path-line[data-cls="q0"]')).toHaveCount(1);

    // Hovering a row highlights its line for a moment.
    const opacity = (cls: string) => page.locator(`path.map-path-line[data-cls="${cls}"]`).first().getAttribute('opacity').then(Number);
    const away = () => page.mouse.move(400, 400);
    // The other lines at 0.35 (spec 145 T19 R7); the rows never fade.
    await rows.nth(1).hover();
    await expect.poll(() => opacity('q0')).toBeLessThan(0.4);
    await expect(rows.nth(1)).toHaveClass(/is-focus/);
    await expect(rows.nth(0)).not.toHaveClass(/is-dim/);
    await expect(rows.nth(0)).toHaveCSS('opacity', '1');
    await away();
    await expect.poll(() => opacity('q0')).toBeGreaterThan(0.5);
    await expect(rows.nth(1)).not.toHaveClass(/is-focus/);

    // A press pins a line: the others fade, its row stays; a second press or Escape lets go.
    await rows.nth(0).click();
    await away();
    await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.nth(1)).toHaveCSS('opacity', '1');
    expect(await opacity('q1')).toBeLessThan(0.4);
    expect(await opacity('q0')).toBeGreaterThan(0.5);
    await rows.nth(0).click();
    await away();
    await expect(rows.nth(0)).toHaveAttribute('aria-pressed', 'false');
    expect(await opacity('q1')).toBeGreaterThan(0.5);
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'false');
    expect(await page.evaluate(() => window.Strom.UI.mapLineFocus)).toBeNull();

    // ▴ folds the legend into its chip with the lines' colours; the chip unfolds it.
    const fold = legend.locator('.map-lines-collapse');
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await fold.click();
    await expect(legend).toHaveCount(0);
    const chip = page.locator('.map-lines-chip');
    await expect(chip).toBeVisible();
    await expect(chip).toHaveAttribute('aria-expanded', 'false');
    await expect(chip).toContainText('Family lines (2)');
    await expect(chip.locator('.map-lines-chip-bars span')).toHaveCount(2);
    await expect(chip).toBeFocused();
    await chip.click();
    await expect(legend).toBeVisible();
    await expect(chip).toHaveCount(0);
    await expect(legend.locator('.map-lines-collapse')).toBeFocused();

    // No line colours: every line in the primary colour, the rows gone, the person stays.
    const off = legend.getByRole('checkbox', { name: 'No line colours' });
    await expect(off).toHaveAttribute('aria-checked', 'false');
    await off.click();
    await expect(legend.getByRole('checkbox', { name: 'No line colours' })).toHaveAttribute('aria-checked', 'true');
    await expect(legend.locator('.map-lines-row')).toHaveCount(0);
    const strokes = await page.locator('path.map-path-line').evaluateAll(els => [...new Set(els.map(e => e.getAttribute('stroke')))]);
    expect(strokes).toEqual(['var(--primary)']);
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Tamsin/);
    await legend.getByRole('checkbox', { name: 'No line colours' }).click();
    await expect(legend.locator('button.map-lines-row')).toHaveCount(2);

    // Without the path the legend goes.
    await page.locator('.map-path-chip-clear').click();
    await expect(page.locator('.map-lines-legend, .map-lines-chip')).toHaveCount(0);
});

test('"All" in the legend colours every line by its family line, lists the lines, highlights one and is remembered on the device (spec 166 C34)', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await setYear(page, 1950);
    const legend = page.locator('.map-lines-legend');
    await expect(legend).toBeVisible();
    // Today's colours by default: the quarters.
    await expect(legend.getByRole('button', { name: 'Quarters' })).toHaveAttribute('aria-pressed', 'true');
    const all = legend.getByRole('button', { name: 'All' });
    await expect(all).toHaveAttribute('aria-pressed', 'false');
    await expect(all).toHaveAttribute('title', 'A colour for each family line');

    await all.click();
    await expect(legend.getByRole('button', { name: 'All' })).toHaveAttribute('aria-pressed', 'true');
    await expect(legend.getByRole('button', { name: 'Quarters' })).toHaveAttribute('aria-pressed', 'false');
    // A row per family line (grandparents and further), the trunk last.
    const rows = legend.locator('button.map-lines-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.map-lines-name')).toHaveText('Quillfen');
    await expect(rows.nth(1).locator('.map-lines-name')).toHaveText('Zandmeer');
    await expect(rows.nth(0).locator('.map-lines-sub')).toHaveText('2 ancestors');
    await expect(legend.locator('.map-lines-row').last()).toHaveText('Trunk: parents and grandparents');
    // The lines in the family lines' colours (the page's variables, both themes), the trunk in the text colour.
    const strokes = () => page.locator('path.map-path-line').evaluateAll(els => els.map(e => `${e.getAttribute('data-cls')}=${e.getAttribute('stroke')}`).sort());
    const drawn = await strokes();
    expect(drawn.filter(s => !s.startsWith('trunk')).every(s => /=var\(--map-rod-[PMD][ST]\d+\)$/.test(s))).toBe(true);
    expect(drawn.filter(s => s.startsWith('trunk')).every(s => s.endsWith('=var(--text)'))).toBe(true);
    const own = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--map-rod-PS0').trim());
    expect(own).toMatch(/^#[0-9a-f]{6}$/);
    await page.evaluate(() => window.Strom.SettingsManager.setTheme('dark'));
    await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--map-rod-PS0').trim())).not.toBe(own);
    await page.evaluate(() => window.Strom.SettingsManager.setTheme('light'));

    // A press pins a line: the other line fades, the trunk less.
    const opacities = () => page.locator('path.map-path-line').evaluateAll(els => els.map(e => [e.getAttribute('stroke'), Number(e.getAttribute('opacity'))] as const));
    await rows.nth(1).click();
    await page.mouse.move(400, 400);
    await expect(rows.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(rows.nth(0)).not.toHaveClass(/is-dim/);
    const pinned = await opacities();
    expect(pinned.some(([, o]) => o < 0.4)).toBe(true);
    expect(pinned.some(([s, o]) => s !== 'var(--text)' && o > 0.5)).toBe(true);

    // Remembered on this device: a new start keeps it; Quarters brings today's colours back.
    expect(await page.evaluate(() => localStorage.getItem('strom.map.lineRods'))).toBe('1');
    await page.reload();
    await expect.poll(() => page.evaluate(() => window.Strom.UI.mapRodsOn())).toBe(true);
    await page.evaluate(() => window.Strom.UI.setMapLineMode('quarter'));
    expect(await page.evaluate(() => window.Strom.UI.mapRodsOn())).toBe(false);
    expect(await page.evaluate(() => localStorage.getItem('strom.map.lineRods'))).toBe('0');
});

test('the ancestors off the timeline are counted under the legend and listed with what is missing and their person page', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {
        maelis: { firstName: 'Maelis', lastName: 'Ostrowbek', gender: 'female', birthDate: '1922', birthPlace: 'Theta', parents: ['tobrin', 'hesper'] },
        tobrin: { firstName: 'Tobrin', lastName: 'Ostrowbek', gender: 'male', birthDate: '1895', partners: ['hesper'] },
        hesper: { firstName: 'Hesper', lastName: 'Corvith', gender: 'female' },
    });
    await choosePerson(page, 'Quillfen', /Tamsin/);
    const legend = page.locator('.map-lines-legend');
    await expect(legend.locator('.map-lines-undated')).toContainText('2 ancestors without a date or place are not on the timeline.');

    const list = legend.getByRole('button', { name: 'List ›' });
    await list.click();
    const pop = page.getByRole('dialog', { name: 'Ancestors not on the timeline' });
    await expect(pop).toBeVisible();
    await expect(list).toHaveAttribute('aria-expanded', 'true');
    const items = pop.locator('.map-lines-und-row');
    await expect(items).toHaveCount(2);
    await expect(pop.locator('.map-lines-und-row', { hasText: 'Tobrin Ostrowbek' })).toContainText('no place');
    await expect(pop.locator('.map-lines-und-row', { hasText: 'Hesper Corvith' })).toContainText('no date or place');
    await expect(items.first().getByRole('button', { name: 'Person page ›' })).toBeVisible();
    await expect(pop.locator('.map-lines-und-foot')).toContainText('Locations of places are added in Places ›');
    // Left of the legend, at its top.
    const pb = (await pop.boundingBox())!;
    const lb = (await legend.boundingBox())!;
    expect(pb.x + pb.width).toBeLessThanOrEqual(lb.x);
    expect(Math.abs(pb.y - lb.y)).toBeLessThanOrEqual(1);

    // Escape closes it and gives the focus back to "List ›".
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    await expect(list).toBeFocused();
    await expect(page.locator('.map-path-chip')).toBeVisible();

    // A person page from the list.
    await list.click();
    await pop.locator('.map-lines-und-row', { hasText: 'Hesper Corvith' }).getByRole('button', { name: 'Person page ›' }).click();
    await expect(page.locator('#person-page-modal')).toBeVisible();
    await expect(page.locator('#person-page-modal')).toContainText('Hesper Corvith');
});

test('a line none of whose ancestors is on the timeline is muted in the legend and says "off the timeline" instead of "0 ancestors"', async ({ page }) => {
    await stubTiles(page);
    // Maelis's parents have no place: the mother's lines are known but none of their ancestors is on the timeline.
    await seedPathTree(page, {
        maelis: { firstName: 'Maelis', lastName: 'Ostrowbek', gender: 'female', birthDate: '1922', birthPlace: 'Theta', parents: ['tobrin', 'hesper'] },
        tobrin: { firstName: 'Tobrin', lastName: 'Ostrowbek', gender: 'male', birthDate: '1895', partners: ['hesper'] },
        hesper: { firstName: 'Hesper', lastName: 'Corvith', gender: 'female' },
    });
    await choosePerson(page, 'Quillfen', /Tamsin/);
    const legend = page.locator('.map-lines-legend');
    await expect(legend).toBeVisible();

    // Only the lines with ancestors on the map can be highlighted.
    await expect(legend.locator('button.map-lines-row')).toHaveCount(2);
    const off = legend.locator('.map-lines-row.is-off-timeline');
    await expect(off).toHaveCount(2);
    await expect(off.nth(0)).toHaveText(["Ostrowbekmother's father · off the timeline"]);
    await expect(off.nth(1)).toHaveText(["Corvithmother's mother · off the timeline"]);
    await expect(legend).not.toContainText('0 ancestors');
    // Muted like an unknown line: the name in normal weight and the muted colour, the empty dashed swatch.
    const name = off.first().locator('.map-lines-name');
    await expect(name).toHaveCSS('font-weight', '400');
    const nameColor = await name.evaluate(el => getComputedStyle(el).color);
    const knownColor = await legend.locator('button.map-lines-row .map-lines-name').first().evaluate(el => getComputedStyle(el).color);
    expect(nameColor).not.toBe(knownColor);
    await expect(off.first().locator('.map-lines-swatch')).toHaveCSS('border-top-style', 'dashed');

    // Eighths: Ostrowbek's and Corvith's quarters have no known eighth; the known ones keep their counts.
    await legend.getByRole('button', { name: 'Eighths' }).click();
    await expect(legend.locator('.map-lines-row.is-off-timeline')).toHaveCount(0);

    // A press on the muted row pins nothing.
    await legend.getByRole('button', { name: 'Quarters' }).click();
    await legend.locator('.map-lines-row.is-off-timeline').first().click();
    await expect(legend.locator('button.map-lines-row[aria-pressed="true"]')).toHaveCount(0);
});

test('a person row in the bubble of Migration over time unfolds the person page and the path to that person; with a path the bubble shows its lines', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await setYear(page, 1960);
    await page.locator('.map-marker[data-key="zeta"]').click();
    const popup = page.locator('.map-popup');
    await expect(popup).toBeVisible();
    const tamsin = popup.locator('.map-popup-person', { hasText: 'Tamsin Quillfen' });
    const bram = popup.locator('.map-popup-person', { hasText: 'Bram Pellwick' });
    await expect(tamsin).toHaveAttribute('aria-expanded', 'false');
    await expect(tamsin).toContainText('* 1950');

    // Bram has no ancestor on the map: his page only. Tamsin has: her page and her path; one row open at a time.
    await bram.click();
    await expect(bram).toHaveAttribute('aria-expanded', 'true');
    const acts = popup.locator('.map-popup-person-acts');
    await expect(acts).toHaveCount(1);
    await expect(acts.getByRole('button')).toHaveText(['Person page ›', 'Show in tree ›']);
    await tamsin.click();
    await expect(bram).toHaveAttribute('aria-expanded', 'false');
    await expect(tamsin).toHaveAttribute('aria-expanded', 'true');
    await expect(acts).toHaveCount(1);
    await expect(acts.getByRole('button')).toHaveText(['Person page ›', 'Show in tree ›', '◎ Path to this person']);

    // The path to her: the chip, the bubble closed, the bar at its end (1950).
    await acts.getByRole('button', { name: '◎ Path to this person' }).click();
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Tamsin Quillfen/);
    await expect(popup).toBeHidden();
    await expect(page.locator('.map-time-year')).toHaveText('1950');

    // With the path: Lambda's bubble shows the line met there, Ansel with its dot and year; no path to him (none of his ancestors is on the map).
    await setYear(page, 1950);
    await page.locator('.map-path-point[data-key="lambda"]').click();
    await expect(popup).toBeVisible();
    await expect(popup.locator('.map-popup-line')).toHaveText(["Quillfen · father's father"]);
    const ansel = popup.locator('.map-popup-person', { hasText: 'Ansel Quillfen' });
    await expect(ansel).toContainText('* 1860');
    await expect(ansel.locator('.map-popup-dot')).toHaveCount(1);
    await ansel.click();
    await expect(popup.locator('.map-popup-person-acts').getByRole('button')).toHaveText(['Person page ›', 'Show in tree ›']);
    // The bubble stays left of the legend.
    const pb = (await popup.boundingBox())!;
    const lb = (await page.locator('.map-lines-legend').boundingBox())!;
    expect(pb.x + pb.width).toBeLessThanOrEqual(lb.x);

    // The target's own place: the target is listed and is not offered again.
    await page.keyboard.press('Escape');
    await page.locator('.map-path-target').evaluate(el => el.getAttribute('data-key')).then(k => expect(k).toBe('zeta'));
    await page.evaluate(() => window.Strom.UI.showMapPlace('zeta'));
    const goal = popup.locator('.map-popup-person', { hasText: 'Tamsin Quillfen' });
    await expect(goal).toBeVisible();
    await goal.click();
    await expect(popup.locator('.map-popup-person-acts').getByRole('button')).toHaveText(['Person page ›', 'Show in tree ›']);
});

test('the person page opens the ancestors\' path on the map and its toast brings the page back; the link is greyed out without an ancestor on the map and absent without ancestors', async ({ page }) => {
    await stubTiles(page);
    // Two places of their own each, so the page has its "Places of life".
    await seedPathTree(page, {
        tamsin: { firstName: 'Tamsin', lastName: 'Quillfen', gender: 'female', birthDate: '1950', birthPlace: 'Zeta', deathDate: '2010', deathPlace: 'Eta', parents: ['orrin', 'maelis'] },
        bram: { firstName: 'Bram', lastName: 'Pellwick', gender: 'male', birthDate: '1960', birthPlace: 'Zeta', deathDate: '2020', deathPlace: 'Eta' },
        wren: { firstName: 'Wren', lastName: 'Ashcombe', gender: 'female', birthDate: '1955', birthPlace: 'Zeta', deathDate: '2015', deathPlace: 'Eta', parents: ['odo'] },
        odo: { firstName: 'Odo', lastName: 'Ashcombe', gender: 'male', birthDate: '1925' },
    }, { timeOn: false });
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('tree'));

    const w = page.locator('#person-page-modal');
    await page.evaluate(() => window.Strom.UI.showPersonPage('tamsin' as never));
    const link = w.locator('.pp-map-path');
    await expect(link).toHaveText("◎ Ancestors' path on the map ›");
    await expect(link).not.toHaveAttribute('aria-disabled', 'true');
    // Before "Open in map ›".
    expect(await link.evaluate(el => el.nextElementSibling?.matches('[data-pp-action="map:open"]'))).toBe(true);
    await link.click();

    // The window closes, the map opens in Migration over time with the path at its first year.
    await expect(w).toHaveCount(0);
    await expect(page.locator('body')).toHaveClass(/map-view/);
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Tamsin Quillfen/);
    await expect(page.locator('.map-time-year')).toHaveText('1950');
    await expect(page.locator('.map-time-toggle')).toHaveAttribute('aria-pressed', 'true');
    const toast = page.locator('.toast[data-kind="map-path-back"]');
    await expect(toast).toContainText('Tamsin Quillfen');
    await expect(toast.locator('.toast-action')).toHaveText('‹ Back to the person page');
    // It slides in and comes to rest above the time bar.
    const bar = (await page.locator('#map-timebar').boundingBox())!;
    await expect.poll(async () => { const t = (await toast.boundingBox())!; return t.y + t.height <= bar.y + 1; }).toBe(true);
    await toast.locator('.toast-action').click();
    await expect(page.locator('#person-page-modal h1')).toContainText('Tamsin Quillfen');

    // Ancestors, none of them on the map: greyed out with its sentence, and pressing it does nothing.
    await page.evaluate(() => window.Strom.UI.showPersonPage('wren' as never));
    await expect(w.locator('h1')).toContainText('Wren Ashcombe');
    const off = w.locator('.pp-map-path');
    await expect(off).toHaveAttribute('aria-disabled', 'true');
    await expect(off).toHaveAttribute('title', 'No ancestor has a place on the map yet.');
    await expect(w.locator('.pp-map-path-note')).toHaveText('No ancestor has a place on the map yet.');
    await expect(off).toHaveAttribute('aria-describedby', 'pp-sec-places-path-note');
    // aria-disabled keeps it pressable for a screen reader: the press does nothing.
    await off.dispatchEvent('click');
    await expect(w).toBeVisible();

    // No ancestors at all: no link.
    await page.evaluate(() => window.Strom.UI.showPersonPage('bram' as never));
    await expect(w.locator('h1')).toContainText('Bram Pellwick');
    await expect(w.locator('[data-pp-action="map:open"]')).toBeVisible();
    await expect(w.locator('.pp-map-path')).toHaveCount(0);
    await expect(w.locator('.pp-map-path-note')).toHaveCount(0);
});

test('a person with one or no place of their own and ancestors on the map has the path link on a row of its own, which opens the path; without ancestors there is none', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false });
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('tree'));
    const w = page.locator('#person-page-modal');

    // Elowen is living: her page under Full details (the window follows the protection, spec 151 §6).
    await page.evaluate(() => window.Strom.SettingsManager.setOutputPrivacy('full'));
    // Elowen has no place, her father one: no "Places of life", the link on its own row.
    await page.evaluate(() => window.Strom.UI.showPersonPage('elowen' as never));
    await expect(w.locator('h1')).toContainText('Elowen Yarrowby');
    await expect(w.locator('#pp-sec-places')).toHaveCount(0);
    const row = w.locator('.pp-sec--map-path');
    await expect(row.locator('.pp-map-path')).toHaveText("◎ Ancestors' path on the map ›");
    await expect(row.locator('.pp-map-path')).not.toHaveAttribute('aria-disabled', 'true');
    // Where the section would be: before the timeline.
    expect(await row.evaluate(el => {
        const timeline = el.parentElement?.querySelector(':scope > #pp-sec-timeline');
        return !timeline || !!(el.compareDocumentPosition(timeline) & Node.DOCUMENT_POSITION_FOLLOWING);
    })).toBe(true);

    // Orrin has one place (Eta): the same row, and it opens his path in Migration over time.
    await page.evaluate(() => window.Strom.UI.showPersonPage('orrin' as never));
    await expect(w.locator('h1')).toContainText('Orrin Quillfen');
    await expect(w.locator('#pp-sec-places')).toHaveCount(0);
    await w.locator('.pp-sec--map-path .pp-map-path').click();
    await expect(w).toHaveCount(0);
    await expect(page.locator('body')).toHaveClass(/map-view/);
    await expect(page.locator('.map-path-chip-name')).toHaveText(/Orrin Quillfen/);
    await expect(page.locator('.map-time-toggle')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.map-time-year')).toHaveText('1920');

    // Bram has one place and no ancestors: no link.
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('tree'));
    await page.evaluate(() => window.Strom.UI.showPersonPage('bram' as never));
    await expect(w.locator('h1')).toContainText('Bram Pellwick');
    await expect(w.locator('.pp-map-path')).toHaveCount(0);
    await expect(w.locator('.pp-sec--map-path')).toHaveCount(0);
});

test('the one-time offer of Migration over time stands left of its button; Try it turns the mode on, Not now closes it, and it never comes back', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page, {}, { timeOn: false, mapTimeTip: true });
    const tip = page.locator('.map-time-tip');
    const toggle = page.locator('.map-time-toggle');
    await expect(tip).toBeVisible();
    await expect(tip.locator('h3')).toHaveText('◷ Migration over time');
    await expect(toggle).toContainText('Over time');
    await expect(toggle).toHaveClass(/is-tip/);
    const tb = (await tip.boundingBox())!;
    const bb = (await toggle.boundingBox())!;
    expect(Math.round(tb.width)).toBe(300);
    expect(Math.round(bb.x - (tb.x + tb.width))).toBe(10);

    await tip.getByRole('button', { name: 'Try it' }).click();
    await expect(tip).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).not.toHaveClass(/is-tip/);
    await expect(page.locator('#map-timebar')).toBeVisible();
    await expect(page.locator('.map-scope')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('strom.map.timeTipSeen'))).toBe('1');

    // Off again and the map drawn anew: no offer.
    await toggle.click();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('tree'));
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map'));
    await expect(page.locator('.map-marker').first()).toBeVisible();
    await expect(tip).toHaveCount(0);

    // A fresh start: Not now closes it with the mode off, the focus back on the button, and spends it too.
    await page.evaluate(() => localStorage.removeItem('strom.map.timeTipSeen'));
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('tree'));
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map'));
    await expect(tip).toBeVisible();
    await tip.getByRole('button', { name: 'Not now' }).click();
    await expect(tip).toHaveCount(0);
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(toggle).toBeFocused();
    expect(await page.evaluate(() => localStorage.getItem('strom.map.timeTipSeen'))).toBe('1');
    await page.reload();
    await expect(page.locator('.toolbar')).toBeVisible();
    await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map'));
    await expect(toggle).toBeVisible();
    await expect(tip).toHaveCount(0);
});

test('a change of the UI language while the map is open: its bar, kinds, time bar and the lines legend in the new language', async ({ page }) => {
    await stubTiles(page);
    await seedPathTree(page);
    await choosePerson(page, 'Quillfen', /Tamsin/);
    await expect(page.locator('.map-lines-legend')).toBeVisible();
    // Built in English once; the language changes at run time (Settings), the map stays open
    await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
    const map = page.locator('#map-container');
    await expect(map.locator('.map-zoom-in')).toHaveAttribute('aria-label', 'Vergrößern');
    await expect(map.locator('.map-zoom-in')).toHaveAttribute('title', 'Vergrößern');
    await expect(map.locator('.map-zoom-out')).toHaveAttribute('aria-label', 'Verkleinern');
    await expect(map.locator('.map-fit')).toHaveAttribute('aria-label', 'Alle Orte einpassen');
    await expect(map.locator('.map-time-toggle')).toHaveAttribute('aria-label', 'Migration im Zeitverlauf');
    await expect(map.locator('.map-time-toggle-text')).toHaveText('Zeitverlauf');
    await expect(map.locator('#map-scope-view')).toHaveText('Diese Ansicht');
    await expect(map.locator('#map-scope-tree')).toHaveText('Ganzer Stammbaum');
    await expect(map.locator('.map-path-chip-pre')).toHaveText('Weg zu:');
    await expect(map.locator('.map-path-chip-open')).toHaveAttribute('title', 'Person ändern');
    await expect(map.locator('.map-path-chip-clear')).toHaveAttribute('aria-label', 'Weg aufheben');
    await expect(map.locator('.map-kind[data-kind="birth"] .map-kind-label')).toHaveText('Geburten');
    await expect(map.locator('.map-kinds-row[data-kind="wedding"] .map-kinds-name')).toHaveText('Eheschließungen');
    await expect(map.locator('.map-kinds')).toHaveAttribute('aria-label', 'Arten von Orten');
    await expect(map.locator('.map-kinds-last')).toHaveText('Mindestens eine Art bleibt eingeschaltet.');
    await expect(map.locator('.map-time-range')).toHaveAttribute('aria-label', 'Jahr');
    await expect(map.locator('.map-time-play')).toHaveAttribute('aria-label', 'Abspielen');
    await expect(map.locator('.map-path-entry .map-path-entry-text')).toHaveText('Weg zu einer Person…');
    await expect(map.locator('.map-path-entry-btn .map-path-entry-text')).toHaveText('Weg');
    await expect(map.locator('.map-lines-legend')).toHaveAttribute('aria-label', 'Stammlinien');
    await expect(map.locator('.map-lines-title')).toHaveText('Stammlinien');
    // No English left in the map's own texts and labels (names and places aside)
    const english = await map.evaluate(root => {
        const words = /\b(Zoom|Fit all|Over time|This view|Whole tree|Path to|Births|Deaths|Kinds|Play|Year|Family lines|Clear the path|Change person)\b/;
        const out: string[] = [];
        for (const el of root.querySelectorAll<HTMLElement>('*')) {
            if (el.closest('.map-tiles, .map-markers, .map-attribution')) continue;
            const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent ?? '').join(' ');
            for (const t of [own, el.getAttribute('aria-label') ?? '', el.getAttribute('title') ?? '']) if (words.test(t)) out.push(t);
        }
        return out;
    });
    expect(english).toEqual([]);
    // The controls still work: the scope's chip clears the path
    await map.locator('.map-path-chip-clear').click();
    await expect(map.locator('.map-path-chip')).toBeHidden();
    await expect(map.locator('.map-path-entry')).toBeVisible();
    await expect(map.locator('.map-path-entry')).toHaveAttribute('title', 'Weg zu einer Person');
});
