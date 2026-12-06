import { test, expect, Page, Locator } from '@playwright/test';
import { fakeBridge, fakePlaces, links, openResearch, poll, researchGed, HEAD, UUID, type FakeBridge } from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in Places and on the map (spec 172 §5): the research is on this computer and does
 * not run, so the Places dialog carries the mark after its title (no sentence "on the computer where the research
 * runs" at step 2), and the map's bar, its bubble and the place menu carry it where that sentence stood. A click
 * switches the research on (the quiet link `live?tree=…&do=start`); once it answers, the open dialog takes in its
 * actions and states without closing (Select, ⋯, the chip "At the research", Look up in the research), the search
 * stays, and the map's bar gets "Look up in the research". Invented places and people (the Brindak family).
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const START = `strom-research://live?tree=${UUID}&do=start`;

/** The tree's place key (placeKey): no accents, lowercase, dots and commas as spaces. */
const key = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();

function person(id: string, first: string, birth: [number, string], death: [number, string]): string[] {
    return [
        `0 @${id}@ INDI`, `1 NAME ${first} /Brindak/`, '1 SEX M', `1 REFN ${id}`, '2 TYPE strom-research',
        '1 BIRT', `2 DATE ${birth[0]}`, `2 PLAC ${birth[1]}`,
        '1 DEAT', `2 DATE ${death[0]}`, `2 PLAC ${death[1]}`,
    ];
}

/** Lhota identified by the research, Jinov far away (the app's check marks it), Horní Lhota and H. Lhota off the map. */
const GED = researchGed(HEAD, [
    ...person('P0004', 'Zorbin', [1860, 'Lhota'], [1878, 'Lhotínek']),
    ...person('P0005', 'Quilla', [1865, 'Lhotov'], [1875, 'Jinov']),
    ...person('P0006', 'Yarek', [1870, 'Horní Lhota'], [1880, 'Lhota']),
    ...person('P0007', 'Orvel', [1868, 'H. Lhota'], [1885, 'Lhotov']),
]);

const LHOTA = { lat: 49.6, lon: 15.4 };

/** The research's places; `queued`: H. Lhota in its queue (what it says once it runs again). */
function placesReply(queued: boolean): Record<string, unknown> {
    return {
        rev: queued ? 'p2' : 'p1',
        places: {
            L0001: {
                name: 'Lhota', country: 'CZ', coords: LHOTA, state: 'identified', by: 'research', at: '2026-10-20',
                why: 'The parish of Lhota keeps the records of the family.', forms: ['Lhota'], facts: 2, persons: 2,
            },
        },
        forms: queued ? { 'H. Lhota': { state: 'queued' } } : {},
        queue: { queued: queued ? 1 : 0, running: 0 },
        counts: { offMap: 2, placed: 4, proposed: 0, unlocated: 0 },
    };
}

/** The tree's own locations: Lhota as the research has it, Lhotov by hand, Lhotínek from the map, Jinov from before sources were kept. */
async function setGeos(page: Page): Promise<void> {
    await page.evaluate(({ lhota }) => {
        const S = window.Strom;
        S.DataManager.getData().places = {
            lhota: { ...lhota, label: 'Lhota' },
            lhotinek: { lat: 49.63, lon: 15.46, label: 'Lhotínek', origin: 'map' },
            lhotov: { lat: 49.57, lon: 15.36, label: 'Lhotov', origin: 'hand' },
            jinov: { lat: 50.3, lon: 16.9, label: 'Jinov' },
        };
        S.TreeRenderer.render();
        S.UI.dismissUndoToast();
        document.querySelectorAll('.toast').forEach(t => t.remove());
    }, { lhota: LHOTA });
}

/** The research tree with its places; its research switched off (it answers "off") once its first answer is known. */
async function setupOff(page: Page): Promise<FakeBridge> {
    const b = await fakeBridge(page, {
        features: ['places.identify', ...LIVE], links: LINKS, live: { idleMinutes: 0, writes: [] },
        treeGed: GED, places: fakePlaces({ reply: placesReply(false) }),
    });
    await openResearch(page, { ged: GED });
    await poll(page);
    await setGeos(page);
    b.down = true;
    await poll(page);
    // Meanwhile the research has H. Lhota in its queue: it shows once the research runs again.
    b.places!.reply = placesReply(true);
    return b;
}

/** Map tiles answered locally (and already acknowledged); the geocoder finds nothing. */
async function stubMap(page: Page): Promise<void> {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.addInitScript(() => {
        const raw = localStorage.getItem('strom-settings');
        const settings = raw ? JSON.parse(raw) : {};
        settings.mapTiles = true;
        localStorage.setItem('strom-settings', JSON.stringify(settings));
    });
    await page.route('**://nominatim.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }));
}

const modal = (page: Page): Locator => page.locator('#places-modal');
const badge = (page: Page): Locator => modal(page).locator('.modal-header > .research-live--badge');
const row = (page: Page, name: string): Locator => modal(page).locator(`.place-row[data-key="${key(name)}"]`);
const chip = (page: Page, f: string): Locator => modal(page).locator(`.places-chip[data-filter="${f}"]`);
const AWAY = 'on the computer where the research runs';

test.describe('Research off: Places and the map', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('Places: the mark after the title, no sentence of step 2; switched on, the research\'s actions and states come in place, the search stays', async ({ page }) => {
        const b = await setupOff(page);
        await page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
        await expect(modal(page)).toBeVisible();
        const mark = badge(page).getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'The research adds place states and look-ups once it runs.');
        await expect(badge(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The mark says it: no sentence where the research's steps go.
        await expect(modal(page).locator('.places-step-note')).toHaveCount(0);
        await expect(modal(page)).not.toContainText(AWAY);
        // No research action while it does not run.
        await expect(modal(page).locator('.places-select-btn, .places-more-btn, .place-look, .places-selbar')).toHaveCount(0);
        await expect(chip(page, 'research')).toHaveCount(0);
        await expect(row(page, 'Horní Lhota')).toBeVisible();

        // A search being typed stays over the switch-on.
        await page.locator('#places-filter').fill('Lhot');
        await mark.click();
        expect(await links(page)).toEqual([START]);
        await expect(badge(page).locator('.rs-mark--pend')).toHaveText('Switching on…');
        b.down = false;
        await poll(page);
        // Switched on: the mark's place stays, the dialog is still open and takes in the research.
        await expect(badge(page)).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(modal(page)).toBeVisible();
        await expect(modal(page).locator('.places-select-btn')).toBeVisible();
        await expect(modal(page).locator('.places-more-btn')).toBeVisible();
        await expect(modal(page).locator('.places-selbar')).toHaveCount(1);
        await expect(row(page, 'Horní Lhota').locator('.place-look')).toBeVisible();
        await expect(chip(page, 'research')).toBeVisible();
        await expect(row(page, 'H. Lhota')).toHaveAttribute('data-state', 'queued');
        await expect(page.locator('#places-filter')).toHaveValue('Lhot');
        await expect(modal(page).locator('.places-step-note')).toHaveCount(0);
        await expect(page.locator('#busy-announce')).toHaveText('Research on.');

        // Opened again with the research on: no mark.
        await page.evaluate(() => window.Strom.UI.closePlacesManager());
        await page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
        await expect(badge(page)).toBeHidden();
    });

    test('the map: the mark in the bar and in the bubble where the sentence stood; switched on, the bar gets Look up in the research', async ({ page }) => {
        await stubMap(page);
        const b = await setupOff(page);
        // The bubble of a location to check: the mark instead of "Check in the research works on the computer with the research".
        await page.evaluate((k) => window.Strom.UI.showPlaceOnMap(k), key('Jinov'));
        await expect(page.locator('#map-container')).toBeVisible();
        const popup = page.locator('.map-popup');
        await expect(popup.locator('.map-popup-check')).toBeVisible();
        await expect(popup.locator('.map-popup-badge .research-live--badge button.rs-mark')).toHaveText('Research off·Switch on');
        await expect(popup).not.toContainText('works on the computer with the research');
        await expect(popup.locator('.map-popup-checkres')).toHaveCount(0);

        await page.evaluate(() => { window.Strom.UI.closeMapPopup(); window.Strom.UI.setMapScope('tree'); });
        const bar = page.locator('#map-status');
        await expect(bar).toBeVisible();
        const mark = bar.locator('.map-status-badge .research-live--badge button.rs-mark');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'Places can be looked up in the research once it runs.');
        await expect(bar.locator('.map-status-sub')).toHaveCount(0);
        await expect(bar).not.toContainText('on the computer where it runs');
        await expect(bar.locator('.map-status-research')).toHaveCount(0);
        await mark.click();
        expect(await links(page)).toEqual([START]);
        b.down = false;
        await poll(page);
        // Switched on: the bar stays and offers the research's lookup; the mark is gone with its line.
        await expect(bar.locator('.map-status-research')).toBeVisible({ timeout: 15_000 });
        await expect(bar).toBeVisible();
        await expect(bar.locator('.research-live--badge:not([hidden]):not(.is-reserved)')).toHaveCount(0);
        await expect(page.locator('#places-modal')).toBeHidden();
    });
});

test.describe('Research off: Places in a narrow window of the computer', () => {
    test.use({ viewport: { width: 600, height: 900 } });

    test('≤ 640 px with the research here: the mark says it, no "on the computer" at step 2', async ({ page }) => {
        // A computer's window (no touch), the research switched off here (spec 172, question 3): off, not a phone.
        await setupOff(page);
        await page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));
        await expect(modal(page)).toBeVisible();
        await expect(badge(page).getByRole('button')).toHaveText('Research off·Switch on');
        await page.evaluate(() => {
            const steps = document.querySelector<HTMLElement>('#places-modal .places-steps');
            if (steps?.hidden) document.querySelector<HTMLElement>('#places-modal .places-steps-toggle')?.click();
        });
        await expect(modal(page).locator('.places-steps')).toBeVisible();
        await expect(modal(page).locator('.places-step-note')).toHaveCount(0);
        await expect(modal(page)).not.toContainText(AWAY);
    });
});
