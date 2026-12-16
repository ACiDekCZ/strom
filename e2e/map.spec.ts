import { test, expect, Page } from '@playwright/test';
import { openApp, card, createFirstPerson, addRelation } from './helpers.js';

/**
 * Map view (A6). The map is the one place that talks to the internet, so these
 * tests never let it: both the tile server and the geocoder are intercepted.
 * That also pins the promise the UI makes — nothing but place names is sent.
 */

/**
 * Serve a 1×1 PNG for every tile, so no request reaches OpenStreetMap.
 * Also pre-acknowledges the one-time "tiles come from OSM" notice (it has its
 * own test below); pass acknowledge: false to see the notice itself.
 */
async function stubTiles(page: Page, opts: { acknowledge?: boolean } = {}): Promise<void> {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );
    await page.route('**://tile.openstreetmap.org/**', route =>
        route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    if (opts.acknowledge !== false) {
        await page.addInitScript(() => {
            const raw = localStorage.getItem('strom-settings');
            const settings = raw ? JSON.parse(raw) : {};
            settings.mapTiles = true;
            localStorage.setItem('strom-settings', JSON.stringify(settings));
        });
    }
}

/** Answer the geocoder locally and record exactly what was asked for. */
async function stubGeocoder(page: Page, answers: Record<string, [number, number]>): Promise<string[]> {
    const asked: string[] = [];
    await page.route('**://nominatim.openstreetmap.org/**', route => {
        const q = new URL(route.request().url()).searchParams.get('q') ?? '';
        asked.push(q);
        const hit = answers[q];
        route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(hit ? [{ lat: String(hit[0]), lon: String(hit[1]), display_name: `${q}, Test` }] : []),
        });
    });
    return asked;
}

/**
 * Toasts and the "add family" offer sit bottom-centre, right over the map's
 * status bar (Find on the map, Places): a click there would wait them out, the undo
 * toast even longer (hovering it pauses its countdown). Clear the ones the
 * test's own seeding or a previous step raised before clicking the bar.
 */
async function clearToasts(page: Page): Promise<void> {
    await page.evaluate(() => {
        window.Strom.UI.dismissUndoToast();
        document.querySelectorAll('.toast, .family-offer').forEach(t => t.remove());
    });
}

/**
 * Give the sample tree exactly these places and nothing else. The tree ships
 * with places AND their coordinates (that is the point of it), so a test that
 * wants to control what is on the map must clear them first — otherwise it is
 * counting the sample tree's markers, not its own.
 */
async function setPlaces(page: Page, places: Record<string, string>): Promise<void> {
    await page.evaluate((wanted) => {
        const dm = window.Strom.DataManager;
        // Events and weddings name places too.
        for (const p of Object.values(dm.getData().persons)) for (const e of p.events ?? []) delete e.place;
        for (const u of Object.values(dm.getData().partnerships)) { delete u.startPlace; delete u.endPlace; }
        for (const p of dm.getAllPersons()) {
            dm.updatePerson(p.id, { birthPlace: '', deathPlace: '' });
        }
        dm.getData().places = {};
        for (const [name, place] of Object.entries(wanted)) {
            const p = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === name);
            if (p) dm.updatePerson(p.id, { birthPlace: place });
        }
        window.Strom.TreeRenderer.render();
    }, places);
    await clearToasts(page);
}

/**
 * Coordinates put on the tree's places directly, keyed as the tree keys them
 * (placeKey: lowercase, no accents), for tests where the lookup is only the way
 * to get markers. The lookup itself (consent, what is sent, one request a
 * second) is the first lookup test's subject.
 */
async function seedCoords(page: Page, coords: Record<string, [number, number]>): Promise<void> {
    await page.evaluate((wanted) => {
        const data = window.Strom.DataManager.getData();
        data.places = { ...(data.places ?? {}) };
        for (const [key, [lat, lon]] of Object.entries(wanted)) data.places[key] = { lat, lon };
        window.Strom.TreeRenderer.render();
    }, coords);
}

/** The usual two: Johan in Greenwich, his father Peter in Pembroke. */
async function seedPlaces(page: Page): Promise<void> {
    await setPlaces(page, { 'Johan': 'Greenwich', 'Peter': 'Pembroke' });
}

test('the sample tree is on the map the moment it loads', { tag: '@smoke' }, async ({ page }) => {
    await stubTiles(page);
    // No geocoder stub on purpose: if the demo needed a lookup, this route would
    // never be called and the test would show an empty map.
    let asked = 0;
    await page.route('**://nominatim.openstreetmap.org/**', route => { asked++; void route.abort(); });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await page.getByRole('button', { name: 'Whole tree' }).click();

    // The demo ships its own coordinates: places show up with nothing sent.
    await expect(page.locator('.map-marker').first()).toBeVisible();
    expect(await page.locator('.map-marker').count()).toBeGreaterThanOrEqual(8);
    expect(asked).toBe(0);
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
});

test('first open shows the tiles notice and fetches nothing until it is read', async ({ page }) => {
    let tilesFetched = 0;
    await page.route('**://tile.openstreetmap.org/**', route => {
        tilesFetched++;
        void route.fulfill({ status: 200, contentType: 'image/png', body: Buffer.alloc(0) });
    });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    await page.getByRole('button', { name: 'Map', exact: true }).click();

    // The notice stands where the map would be; nothing has been fetched.
    await expect(page.locator('.map-tiles-notice')).toBeVisible();
    expect(tilesFetched).toBe(0);
    await expect(page.locator('.map-marker')).toHaveCount(0);

    await page.getByRole('button', { name: 'Show the map' }).click();
    await expect(page.locator('.map-marker').first()).toBeVisible();
    await expect(page.locator('.map-tiles-notice')).toHaveCount(0);

    // Once read, it stays read: leave the map and come back, no notice.
    await page.getByRole('button', { name: 'Family', exact: true }).click();
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('.map-tiles-notice')).toHaveCount(0);
});

test('the map offers to look up places after consent, plots them, never scrolls under its controls; the coordinates are stored in the tree, so no second lookup', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, { Greenwich: [51.48, 0.0], Pembroke: [51.67, -4.91] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('#map-container')).toBeVisible();
    await clearToasts(page);
    // Nothing has coordinates yet, so the map says so and offers the lookup.
    const lookUp = page.getByRole('button', { name: /Find \d+ places? on the map/ });
    await expect(lookUp).toBeVisible();
    await lookUp.click();
    // Consent is asked for before anything is sent.
    await expect(page.getByText(/gets \d+ place names? .*and searches by them only/)).toBeVisible();
    expect(asked).toEqual([]);
    // The second place waits until the progress is seen (a route added later is asked first).
    let release!: () => void;
    const held = new Promise<void>(r => { release = r; });
    await page.route('**://nominatim.openstreetmap.org/**', async route => {
        if (asked.length > 0) await held;
        await route.fallback();
    });
    await page.locator('#confirm-ok-btn').click();
    // While it looks up (2h): what runs with "k of n" at the right, the one 4 px bar, Cancel at the right.
    const geo = page.locator('#map-status .map-geo-prog');
    await expect(geo.locator('.prog-t')).toHaveText('Finding places on the map…');
    await expect(geo.locator('.prog-k')).toHaveText(/^[01] of 2$/);
    // The bar is drawn anew with each step: read on the bar as it is now, not on a copy just replaced.
    await expect(geo.locator('.bar')).toHaveCSS('height', '4px');
    await expect(geo.locator('.prog-acts').getByRole('button', { name: 'Cancel' })).toBeVisible();
    release();
    // Markers appear for both places.
    await expect(page.locator('.map-marker')).toHaveCount(2, { timeout: 15000 });
    expect([...asked].sort()).toEqual(['Greenwich', 'Pembroke']);
    // Only place names left the app — no family data rode along.
    expect(asked.join(' ')).not.toMatch(/Johan|Berg|1825/);
    // Tiles are drawn under the markers.
    expect(await page.locator('.map-tile').count()).toBeGreaterThan(0);
    const firstRound = asked.length;

    // Tiles and markers overflow the container by design. If it were ever a
    // scroll container, focus landing on a marker would scroll the whole map
    // sideways and leave the controls half off-screen.
    const scrolled = await page.evaluate(() => {
        const c = document.getElementById('map-container') as HTMLElement;
        c.scrollLeft = 200;  // even asked directly, it must not move
        c.scrollTop = 200;
        return { left: c.scrollLeft, top: c.scrollTop };
    });
    expect(scrolled).toEqual({ left: 0, top: 0 });
    const scope = await page.locator('.map-scope').boundingBox();
    expect(scope?.x).toBeGreaterThanOrEqual(0);

    // The coordinates live in the tree's own data...
    expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().places ?? {}).sort()))
        .toEqual(['greenwich', 'pembroke']);

    // ...so leaving and returning re-plots them without asking anyone again.
    await page.getByRole('button', { name: 'Family', exact: true }).click();
    await expect(page.locator('#map-container')).toBeHidden();
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('.map-marker')).toHaveCount(2);
    expect(asked.length).toBe(firstRound);
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
});

test('a lookup without an answer (§10.3): the network down stops the run with its sentence and Try again, nothing counted as not found', async ({ page }) => {
    await stubTiles(page);
    let down = true;
    const asked: string[] = [];
    await page.route('**://nominatim.openstreetmap.org/**', route => {
        const q = new URL(route.request().url()).searchParams.get('q') ?? '';
        asked.push(q);
        if (down) return route.abort('internetdisconnected');
        return route.fulfill({ status: 200, contentType: 'application/json',
            body: JSON.stringify([{ lat: q === 'Greenwich' ? '51.48' : '51.67', lon: q === 'Greenwich' ? '0.0' : '-4.91', display_name: `${q}, Test` }]) });
    });
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.locator('#confirm-ok-btn').click();
    const failed = page.locator('#map-status .busy-msg.is-err[role="alert"]');
    await expect(failed.locator('.busy-msg__text')).toHaveText('The service is not available (network error).');
    // The run stopped at the first place; no "not found" toast.
    expect(asked).toHaveLength(1);
    await expect(page.locator('.toast', { hasText: 'not found' })).toHaveCount(0);
    await expect(page.locator('#map-status')).not.toContainText('not found by the map');
    down = false;
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('.map-marker')).toHaveCount(2, { timeout: 15000 });
    await expect(failed).toHaveCount(0);
});

test('the service\'s request limit (429) and no answer in 10 s are said as such', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-11-18T10:00:00Z') });
    await stubTiles(page);
    let reply: 'limit' | 'silent' = 'limit';
    await page.route('**://nominatim.openstreetmap.org/**', route => {
        if (reply === 'limit') return route.fulfill({ status: 429, contentType: 'application/json', body: '[]' });
        return undefined;   // never answers
    });
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.locator('#confirm-ok-btn').click();
    const failed = page.locator('#map-status .busy-msg.is-err');
    await expect(failed.locator('.busy-msg__text')).toHaveText('The service refuses more requests right now (request limit). Another attempt is possible later.');
    reply = 'silent';
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(page.locator('#map-status .map-geo-prog')).toBeVisible();
    await page.clock.runFor(11_000);
    await expect(failed.locator('.busy-msg__text')).toHaveText('The service did not answer within 10 s.');
});

test('of several towns of the same name the lookup takes the one nearest the tree\'s other places, in one request; a location placed by hand stays', async ({ page }) => {
    await stubTiles(page);
    const urls: URL[] = [];
    const village = (lat: number, lon: number, region: string) =>
        ({ lat: String(lat), lon: String(lon), name: 'Lhota', display_name: `Lhota, ${region}`, category: 'boundary', type: 'administrative', addresstype: 'village' });
    await page.route('**://nominatim.openstreetmap.org/**', route => {
        const url = new URL(route.request().url());
        urls.push(url);
        // The geocoder ranks the Lhota 200 km away first.
        const body = url.searchParams.get('q') === 'Lhota'
            ? [village(49.7, 13.3, 'Plzeň'), village(49.3, 16.6, 'Brno'), village(50.1, 15.1, 'Kolín')] : [];
        void route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await setPlaces(page, { 'Johan': 'Lhota', 'Peter': 'Brno' });
    // Brno was placed by hand: it is not looked up again, and it tells where the family lived.
    const brno = { lat: 49.19, lon: 16.61, origin: 'hand', at: '2026-10-01' };
    await page.evaluate(geo => { window.Strom.DataManager.getData().places = { brno: geo }; }, brno);

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find 1 place on the map/ }).click();
    // The consent names the map and its service, how the location is kept and who decides the rest (§6).
    const consent = page.locator('#confirmation-modal');
    await expect(consent).toContainText('Find places on the map online?');
    await expect(consent).toContainText('The OpenStreetMap map (the Nominatim service) gets 1 place name');
    await expect(consent).toContainText('“Map (OpenStreetMap)”');
    await expect(page.locator('#confirm-ok-btn')).toHaveText('Find on the map');
    await page.locator('#confirm-ok-btn').click();
    await expect(page.locator('.map-marker')).toHaveCount(2, { timeout: 15000 });
    // Picked by itself of three towns: the toast says so, Review › opens Places on what is to decide.
    const toast = page.locator('.toast', { hasText: 'The map found 1 place and picked it from several towns of the same name.' });
    await expect(toast).toBeVisible();
    await expect(page.locator('.map-marker[data-key="lhota"]')).toHaveClass(/is-unconfirmed/);
    await expect(page.locator('.map-marker[data-key="brno"]')).not.toHaveClass(/is-unconfirmed/);
    await expect(page.locator('.map-attribution')).toContainText('© OpenStreetMap contributors');
    await toast.getByRole('button', { name: 'Review ›' }).click();
    await expect(page.locator('#places-modal .places-chip[data-filter="decide"]')).toHaveAttribute('aria-pressed', 'true');
    await page.evaluate(() => window.Strom.UI.closePlacesManager());

    // One request for Lhota, with room for several hits.
    expect(urls.map(u => u.searchParams.get('q'))).toEqual(['Lhota']);
    expect(urls[0]!.searchParams.get('limit')).toBe('5');
    const places = await page.evaluate(() => window.Strom.DataManager.getData().places);
    expect(places?.lhota).toMatchObject({ lat: 49.3, lon: 16.6, townChoices: 3, origin: 'map' });
    expect(places?.brno).toEqual(brno);
});

test('coordinates survive a reload — they are part of the tree', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, { 'Kolín': [50.0281, 15.2003] });

    // A tree of its own: this is about coordinates the USER looked up, not the
    // ones the sample tree ships with.
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        dm.updatePerson(dm.getAllPersons()[0].id, { birthPlace: 'Kolín' });
    });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.locator('#confirm-ok-btn').click();
    await expect(page.locator('.map-marker')).toHaveCount(1, { timeout: 15000 });
    expect(asked).toEqual(['Kolín']);

    // Reopening the app must not lose them. The load path rebuilds the tree
    // field by field, and once quietly dropped this one — so every coordinate
    // the user had looked up was gone the next time they opened the app.
    await page.reload();
    // A reload keeps the view (1101): the app comes back straight onto the map.
    await expect(page.locator('#map-container')).toBeVisible();
    expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().places ?? {})))
        .toEqual(['kolin']);
    await expect(page.locator('.map-marker')).toHaveCount(1);
    expect(asked).toEqual(['Kolín']);  // nothing looked up a second time
});

test('a marker tells you who belongs to the place and takes you to them', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, {});

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await seedCoords(page, { greenwich: [51.48, 0.0], pembroke: [51.67, -4.91] });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    // Known coordinates: nothing to look up, nothing asked.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
    expect(asked).toEqual([]);

    await page.locator('.map-marker[data-key="greenwich"] .map-marker-dot').click();
    await expect(page.locator('.map-popup')).toBeVisible();
    const johan = page.locator('.map-popup-person', { hasText: 'Johan' });
    await johan.click();

    // A person's row unfolds its actions (spec 145 T19 §1); the person page opens over the map.
    await expect(johan).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.map-popup-person-acts').getByRole('button', { name: 'Person page ›' }).click();
    await expect(page.locator('#person-page-modal')).toBeVisible();
    await expect(page.locator('#person-page-modal')).toContainText('Johan');
});

test('two places close together stay separately clickable', async ({ page }) => {
    await stubTiles(page);
    // Greenwich and Westminster are a few km apart: at any sensible zoom their
    // labels overlap. The label of one must never swallow the other's dot.
    const asked = await stubGeocoder(page, {});

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await setPlaces(page, { 'Johan': 'Greenwich', 'Peter': 'Westminster' });
    await seedCoords(page, { greenwich: [51.4826, -0.0077], westminster: [51.4994, -0.1273] });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    // Known coordinates: nothing to look up, nothing asked.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
    expect(asked).toEqual([]);

    for (const key of ['greenwich', 'westminster']) {
        await page.locator(`.map-marker[data-key="${key}"] .map-marker-dot`).click();
        await expect(page.locator('.map-popup')).toBeVisible();
        await page.locator('.map-popup-close').click();
    }
});

test('panning re-positions the same tile images instead of rebuilding them', async ({ page }) => {
    await stubTiles(page);
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('.map-tile').first()).toBeVisible();

    // Tag one tile so we can tell whether it survives a pan (diffed, the same
    // <img> re-positioned) or is thrown away and rebuilt (innerHTML — the case
    // that flashed the map background black for a frame).
    const startLeft = await page.evaluate(() => {
        const img = document.querySelector('.map-tiles .map-tile') as HTMLElement;
        img.setAttribute('data-probe', '1');
        return img.style.left;
    });

    await page.evaluate(() => {
        const el = document.getElementById('map-container')!;
        const pe = (type: string, x: number, y: number) =>
            new PointerEvent(type, { pointerId: 1, clientX: x, clientY: y, bubbles: true, cancelable: true, pointerType: 'touch' });
        el.dispatchEvent(pe('pointerdown', 400, 300));
        el.dispatchEvent(pe('pointermove', 340, 260));
        el.dispatchEvent(pe('pointerup', 340, 260));
    });

    const probe = page.locator('.map-tile[data-probe="1"]');
    await expect(probe).toHaveCount(1);   // still the very same element
    await expect.poll(() => probe.evaluate((el: HTMLElement) => el.style.left)).not.toBe(startLeft);
});

test('a two-finger pinch steps the map zoom in', async ({ page }) => {
    await stubTiles(page);
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await expect(page.locator('.map-tile').first()).toBeVisible();

    const before = await page.evaluate(() => window.Strom.UI.mapZoom);

    // Two fingers starting 40px apart, spread to ~280px — well past the step
    // threshold, so the integer tile zoom advances.
    await page.evaluate(() => {
        const el = document.getElementById('map-container')!;
        const pe = (type: string, id: number, x: number) =>
            new PointerEvent(type, { pointerId: id, clientX: x, clientY: 300, bubbles: true, cancelable: true, pointerType: 'touch' });
        el.dispatchEvent(pe('pointerdown', 1, 380));
        el.dispatchEvent(pe('pointerdown', 2, 420));
        el.dispatchEvent(pe('pointermove', 1, 260));
        el.dispatchEvent(pe('pointermove', 2, 540));
        el.dispatchEvent(pe('pointerup', 1, 260));
        el.dispatchEvent(pe('pointerup', 2, 540));
    });

    await expect.poll(() => page.evaluate(() => window.Strom.UI.mapZoom)).toBeGreaterThan(before);
});

test('offline, the map says so instead of showing a blank canvas', async ({ page, context }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, {});

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await seedCoords(page, { greenwich: [51.48, 0.0], pembroke: [51.67, -4.91] });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    // Known coordinates: nothing to look up, nothing asked.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
    expect(asked).toEqual([]);

    await context.setOffline(true);
    await page.getByRole('button', { name: 'Whole tree' }).click();
    await expect(page.getByText(/No internet/i)).toBeVisible();

    // The coordinates are the user's own data — they keep working offline.
    await expect(page.locator('.map-marker')).toHaveCount(2);
    await context.setOffline(false);
});

/**
 * The OSM tile server as it answers a request it refuses: HTTP 200 with the
 * "Access blocked" picture and Cache-Control: no-cache (a real tile carries a
 * max-age). `refuseTagged` also refuses requests carrying X-Requested-With.
 * Returns what was asked: the X-Requested-With of each tile request.
 */
async function stubRefusingTiles(page: Page, opts: { refuseTagged: boolean }): Promise<string[]> {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );
    const tagged: string[] = [];
    await page.route('**://tile.openstreetmap.org/**', async route => {
        const req = route.request();
        const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'X-Requested-With' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
        const xrw = (await req.allHeaders())['x-requested-with'] ?? '';
        tagged.push(xrw);
        const refused = !xrw || opts.refuseTagged;
        return route.fulfill({
            status: 200, contentType: 'image/png', body: png,
            headers: { ...cors, 'cache-control': refused ? 'no-cache' : 'max-age=86400' },
        });
    });
    await page.addInitScript(() => {
        const raw = localStorage.getItem('strom-settings');
        const settings = raw ? JSON.parse(raw) : {};
        settings.mapTiles = true;
        localStorage.setItem('strom-settings', JSON.stringify(settings));
    });
    return tagged;
}

async function openMapWithTwoPlaces(page: Page): Promise<void> {
    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await seedCoords(page, { greenwich: [51.48, 0.0], pembroke: [51.67, -4.91] });
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
}

test('tiles the server refuses without identification are asked for again with the app id, and drawn', async ({ page }) => {
    await stubGeocoder(page, {});
    const asked = await stubRefusingTiles(page, { refuseTagged: false });
    await openMapWithTwoPlaces(page);

    // Every drawn tile ends up loaded by the tagged request (a blob of its answer).
    const tiles = page.locator('.map-tiles .map-tile');
    await expect.poll(async () => tiles.evaluateAll(els =>
        els.length > 0 && els.every(el => (el as HTMLImageElement).src.startsWith('blob:')))).toBe(true);
    expect(asked.filter(x => x === 'info.stromapp.strom').length).toBeGreaterThan(0);
    await expect(page.locator('.map-tiles-blocked')).toHaveCount(0);
});

test('tiles refused even with the app id: one note instead of the blocked pictures, the points stay', async ({ page }) => {
    await stubGeocoder(page, {});
    const asked = await stubRefusingTiles(page, { refuseTagged: true });
    await openMapWithTwoPlaces(page);

    const note = page.locator('.map-tiles-blocked');
    await expect(note).toBeVisible();
    await expect(note).toHaveText(/OpenStreetMap tile server refused/);
    await expect(note).toHaveCount(1);
    // No tile picture is left showing, and no empty tile draws a frame (a grid
    // of them reads as a map not loaded); the points and the attribution stay.
    await expect.poll(() => page.locator('.map-tiles .map-tile[src]').count()).toBe(0);
    expect(await page.locator('.map-tiles .map-tile').evaluateAll(els =>
        els.length > 0 && els.every(el => getComputedStyle(el).visibility === 'hidden'))).toBe(true);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    await expect(page.locator('.map-attribution')).toBeVisible();

    // Panning asks for nothing more: the refusal holds for the page's life.
    const before = asked.length;
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(note).toBeVisible();
    expect(asked.length).toBe(before);
});

/** §10.3: tiles that do not come (the network down, no answer in 15 s) are said once in the map's corner, with Try again. */
test('tiles that do not come over the network: one sentence in the map\'s corner, Try again draws them, the points stay', async ({ page }) => {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );
    let down = true;
    await page.route('**://tile.openstreetmap.org/**', route =>
        down ? route.abort('internetdisconnected') : route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await page.addInitScript(() => {
        const raw = localStorage.getItem('strom-settings');
        const settings = raw ? JSON.parse(raw) : {};
        settings.mapTiles = true;
        localStorage.setItem('strom-settings', JSON.stringify(settings));
    });
    await stubGeocoder(page, {});
    await openMapWithTwoPlaces(page);

    const note = page.locator('#map-container .map-tiles-failed');
    await expect(note).toBeVisible();
    await expect(note).toHaveCount(1);
    await expect(note).toHaveAttribute('role', 'alert');
    await expect(note).toContainText('The map tiles did not load.');
    // In the top left corner, under the scope (not over the zoom buttons or the bar).
    await expect(page.locator('#map-container .map-topleft > .map-tiles-failed')).toHaveCount(1);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    await expect(page.locator('.map-tiles-blocked')).toHaveCount(0);
    // The tiles that did not come draw no broken-image frames: the one sentence says it.
    expect(await page.locator('.map-tiles .map-tile[data-tile-state="failed"]').evaluateAll(els =>
        els.length > 0 && els.every(el => getComputedStyle(el).visibility === 'hidden'))).toBe(true);

    down = false;
    await note.getByRole('button', { name: 'Try again' }).click();
    await expect(note).toHaveCount(0);
    const tiles = page.locator('.map-tiles .map-tile');
    await expect.poll(() => tiles.evaluateAll(els =>
        els.length > 0 && els.every(el => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0))).toBe(true);
    await expect(page.locator('.map-marker')).toHaveCount(2);
});

test('a tile without an answer for 15 s is said in the corner; when it comes after all, the sentence goes', async ({ page }) => {
    const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );
    const held: (() => Promise<void>)[] = [];
    await page.route('**://tile.openstreetmap.org/**', route => {
        held.push(() => route.fulfill({ status: 200, contentType: 'image/png', body: png }).catch(() => undefined));
    });
    await page.addInitScript(() => {
        const raw = localStorage.getItem('strom-settings');
        const settings = raw ? JSON.parse(raw) : {};
        settings.mapTiles = true;
        localStorage.setItem('strom-settings', JSON.stringify(settings));
    });
    await stubGeocoder(page, {});
    await openApp(page);
    await page.clock.install({ time: new Date('2026-11-18T10:00:00Z') });
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await seedCoords(page, { greenwich: [51.48, 0.0], pembroke: [51.67, -4.91] });
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    await expect.poll(() => held.length).toBeGreaterThan(0);

    const note = page.locator('#map-container .map-tiles-failed');
    await page.clock.runFor(14_000);
    await expect(note).toHaveCount(0);
    await page.clock.runFor(1_500);
    await expect(note).toBeVisible();
    await expect(note).toHaveCount(1);

    // The answers come late: the tiles show and the sentence goes by itself.
    for (const go of held.splice(0)) await go();
    await expect(note).toHaveCount(0);
});

test('the map controls say what they do', async ({ page }) => {
    await stubTiles(page);
    await stubGeocoder(page, { Greenwich: [51.48, 0.0], Pembroke: [51.67, -4.91] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await page.getByRole('button', { name: 'Map', exact: true }).click();

    // The glyphs on these buttons ("+", "−", "⤢") mean nothing on their own —
    // each must carry a real name for screen readers.
    for (const name of ['Zoom in', 'Zoom out', 'Fit all places']) {
        await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
    }
});

test('a place the map cannot find can be matched by hand', async ({ page }) => {
    await stubTiles(page);
    // "Kravaře u Č. Lípy" is how the family writes it and no geocoder knows it;
    // "Kravaře" is a real town. This is the whole point of matching by hand.
    const asked = await stubGeocoder(page, { 'Kravaře': [50.6086, 14.3486], 'Praha': [50.0755, 14.4378] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await setPlaces(page, { 'Johan': 'Praha', 'Peter': 'Kravaře u Č. Lípy' });
    // Praha is placed already: the automatic run asks for the odd one alone.
    await seedCoords(page, { praha: [50.0755, 14.4378] });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: 'Find 1 place on the map', exact: true }).click();
    await page.locator('#confirm-ok-btn').click();

    // The automatic run cannot find it and leaves it behind.
    await expect(page.locator('.toast', { hasText: 'The map did not find 1 place.' })).toBeVisible();
    await expect(page.locator('.map-marker')).toHaveCount(1);
    expect(asked).toEqual(['Kravaře u Č. Lípy']);

    await clearToasts(page);
    await page.getByRole('button', { name: 'Places', exact: true }).click();
    const row = page.locator('.place-row[data-key="kravare u c lipy"]');
    await expect(row).toBeVisible();

    // Search under a name the map does know (not found by the map, kept in the tree: Search differently).
    await row.getByRole('button', { name: 'Search differently' }).click();
    await row.locator('.place-query').fill('Kravaře');
    await row.locator('.place-search-go').click();
    await row.locator('.place-candidate').first().click();

    // The place is on the map...
    await expect(page.locator('.map-marker')).toHaveCount(2, { timeout: 10000 });
    // ...and the tree still calls it what the family calls it.
    const stored = await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const p = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Peter');
        return { place: p?.birthPlace, keys: Object.keys(dm.getData().places ?? {}).sort() };
    });
    expect(stored.place).toBe('Kravaře u Č. Lípy');
    expect(stored.keys).toContain('kravare u c lipy');

    // Nothing is left unplaced, so the lookup offer is gone.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
});

test('a hand search that finds nothing says so and keeps the place', async ({ page }) => {
    await stubTiles(page);
    await stubGeocoder(page, { 'Praha': [50.0755, 14.4378] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await setPlaces(page, { 'Johan': 'Lhota u Nikde' });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: 'Places', exact: true }).click();
    const row = page.locator('.place-row[data-key="lhota u nikde"]');
    // The row's Find on the map asks the map at once (DEV mista-dohledani §4): the consent first.
    await row.getByRole('button', { name: 'Find on the map' }).click();
    await page.locator('#confirm-ok-btn').click();

    await expect(row.getByText(/The map found nothing under Lhota u Nikde/)).toBeVisible({ timeout: 10000 });
    // A failed search must not invent coordinates.
    expect(await page.evaluate(() => Object.keys(window.Strom.DataManager.getData().places ?? {}))).toEqual([]);
});

test('a pin in the wrong place can be fixed from the map', async ({ page }) => {
    await stubTiles(page);
    // "Boston" lands in the USA first — the family means the one in England.
    await stubGeocoder(page, {
        'Boston': [42.3601, -71.0589],
        'Boston, Lincolnshire': [52.9788, -0.0269],
    });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await setPlaces(page, { 'Johan': 'Boston' });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.locator('#confirm-ok-btn').click();
    await expect(page.locator('.map-marker')).toHaveCount(1, { timeout: 15000 });
    expect(await page.evaluate(() => window.Strom.DataManager.getData().places?.boston?.lon))
        .toBeCloseTo(-71.06, 1);  // wrong Boston

    // The pin is reachable from the marker itself — that is where you see it.
    await page.locator('.map-marker[data-key="boston"] .map-marker-dot').click();
    await page.getByRole('button', { name: /Wrong spot/i }).click();
    const row = page.locator('.place-row[data-key="boston"]');
    // Coming from the marker, the search is already open — that is the point.
    await expect(row.locator('.place-query')).toBeVisible();
    await row.locator('.place-query').fill('Boston, Lincolnshire');
    await row.locator('.place-search-go').click();
    await row.locator('.place-candidate').first().click();

    expect(await page.evaluate(() => window.Strom.DataManager.getData().places?.boston?.lon))
        .toBeCloseTo(-0.03, 1);  // right Boston
    await expect(page.locator('.map-marker')).toHaveCount(1);
});

test('places can be fixed without going to the map', async ({ page }) => {
    await stubTiles(page);
    await stubGeocoder(page, { 'Kolín': [50.0281, 15.2003] });

    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
    await addRelation(page, 'Jan', 'parent', 'Otec', 'Novak');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const set = (n: string, place: string) => {
            const p = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === n);
            if (p) dm.updatePerson(p.id, { birthPlace: place });
        };
        set('Jan', 'Kolin');
        set('Otec', 'Beroun');
        // Only Jan on screen: the dialog must still cover the whole tree, since
        // "this view" means nothing when you are not looking at the map.
        window.Strom.TreeRenderer.setFocusDepth(0, 0);
    });

    // Renaming a place is a data job, so it is reachable from the tree manager.
    await page.evaluate(() => window.Strom.UI.showTreeManagerDialog());
    await page.locator('.tree-row-menu-btn').first().click();
    await page.locator('.tree-row-menu-item', { hasText: 'Places' }).click();

    await expect(page.locator('#places-modal')).toBeVisible();
    await expect(page.locator('.place-row')).toHaveCount(2);   // whole tree, not the view

    // Fix the spelling; every use in the tree follows.
    const row = page.locator('.place-row[data-key="kolin"]');
    await row.getByRole('button', { name: '✎ Rename…' }).click();
    await row.locator('.place-new-name').fill('Kolín');
    await row.locator('.place-rename-go').click();
    expect(await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        return dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Jan')?.birthPlace;
    })).toBe('Kolín');

    // Escape goes back where it came from.
    await page.keyboard.press('Escape');
    await expect(page.locator('#places-modal')).toHaveCount(0);
    await expect(page.locator('#tree-manager-modal')).toHaveClass(/active/);
});

test('a pin can be removed, and the place stays', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, {});

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);
    await seedCoords(page, { greenwich: [51.48, 0.0], pembroke: [51.67, -4.91] });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await expect(page.locator('.map-marker')).toHaveCount(2);
    // Known coordinates: nothing to look up, nothing asked.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeHidden();
    expect(asked).toEqual([]);

    await clearToasts(page);
    await page.getByRole('button', { name: 'Places', exact: true }).click();
    await page.locator('.place-row[data-key="greenwich"]').getByRole('button', { name: 'Remove' }).click();

    // The pin is gone from the map, but nobody lost their birthplace.
    await expect(page.locator('.map-marker')).toHaveCount(1);
    const after = await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const p = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === 'Johan');
        return { place: p?.birthPlace, keys: Object.keys(dm.getData().places ?? {}) };
    });
    expect(after.place).toBe('Greenwich');
    expect(after.keys).toEqual(['pembroke']);
});

test('renaming a place fixes it everywhere and keeps its pin', async ({ page }) => {
    await stubTiles(page);
    await stubGeocoder(page, { 'Grenwich': [51.48, 0.0] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    // The same typo on two people — a rename must catch both.
    await setPlaces(page, { 'Johan': 'Grenwich', 'Peter': 'Grenwich' });

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.locator('#confirm-ok-btn').click();
    await expect(page.locator('.map-marker')).toHaveCount(1, { timeout: 15000 });

    await clearToasts(page);
    await page.getByRole('button', { name: 'Places', exact: true }).click();
    const row = page.locator('.place-row[data-key="grenwich"]');
    await row.getByRole('button', { name: '✎ Rename…' }).click();
    await row.locator('.place-new-name').fill('Greenwich');
    await row.locator('.place-rename-go').click();

    const after = await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const places = dm.getAllPersons()
            .filter((x: { firstName: string }) => ['Johan', 'Peter'].includes(x.firstName))
            .map((x: { birthPlace?: string }) => x.birthPlace);
        return { places, keys: Object.keys(dm.getData().places ?? {}) };
    });
    // Both people renamed...
    expect(after.places).toEqual(['Greenwich', 'Greenwich']);
    // ...and the coordinates moved to the new key rather than being orphaned.
    expect(after.keys).toEqual(['greenwich']);
    await expect(page.locator('.map-marker')).toHaveCount(1);
});

test('nothing is sent when the user declines', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, { Greenwich: [51.48, 0.0] });

    await openApp(page);
    await page.getByRole('button', { name: 'Try the small sample' }).click();
    await expect(card(page, 'Johan')).toBeVisible();
    await seedPlaces(page);

    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: /Find \d+ places? on the map/ }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();

    await expect(page.locator('.map-marker')).toHaveCount(0);
    expect(asked).toEqual([]);
    // The offer is still there — declining is not a permanent no.
    await expect(page.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeVisible();
});

for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    test(`toasts and the family offer rise above the map's status bar at ${size.width}px`, async ({ page }) => {
        await page.setViewportSize(size);
        await stubTiles(page);
        await stubGeocoder(page, { 'Kolín': [50.0281, 15.2003] });
        await openApp(page);
        // A first person raises the "add family" offer; an edit the undo toast.
        await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
        await page.evaluate(() => {
            const dm = window.Strom.DataManager;
            dm.updatePerson(dm.getAllPersons()[0].id, { birthPlace: 'Kolín' });
        });
        await page.evaluate(() => window.Strom.UI.setDisplayViewMode('map'));
        const status = page.locator('#map-status');
        await expect(status.getByRole('button', { name: /Find \d+ places? on the map/ })).toBeVisible();

        const statusTop = (await status.boundingBox())!.y;
        for (const sel of ['.undo-toast.show', '.family-offer.show']) {
            const note = page.locator(sel);
            await expect(note).toBeVisible();
            await expect.poll(async () => {
                const b = await note.boundingBox();
                return b ? b.y + b.height : Infinity;
            }, { message: `${sel} bottom edge` }).toBeLessThanOrEqual(statusTop);
        }
        // So the bar's button takes the click at once, nothing cleared first.
        await status.getByRole('button', { name: /Find \d+ places? on the map/ }).click({ timeout: 2000 });
        await expect(page.locator('#confirm-ok-btn')).toBeVisible();
    });
}

test('the scope switch covers the whole tree, not just the view', async ({ page }) => {
    await stubTiles(page);
    const asked = await stubGeocoder(page, { 'Kolín': [50.0281, 15.2003], 'Beroun': [49.9639, 14.0722] });

    // A tree of its own: the sample tree ships places for everybody, which is
    // exactly what this test needs to control.
    await openApp(page);
    await createFirstPerson(page, 'Jan', 'Novak', { birthDate: '1900' });
    await addRelation(page, 'Jan', 'parent', 'Otec', 'Novak');
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        const set = (n: string, place: string) => {
            const p = dm.getAllPersons().find((x: { firstName: string }) => x.firstName === n);
            if (p) dm.updatePerson(p.id, { birthPlace: place });
        };
        set('Jan', 'Kolín');
        set('Otec', 'Beroun');
        // Narrow the view to Jan alone, so the two scopes differ.
        window.Strom.TreeRenderer.setFocusDepth(0, 0);
    });

    // The lookup covers the scope in use: only Jan is on screen, so only his
    // place is asked about.
    await page.getByRole('button', { name: 'Map', exact: true }).click();
    await clearToasts(page);
    await page.getByRole('button', { name: 'Find 1 place on the map', exact: true }).click();
    await page.locator('#confirm-ok-btn').click();
    await expect(page.locator('.map-marker')).toHaveCount(1, { timeout: 15000 });
    expect(asked).toEqual(['Kolín']);

    // Widening to the whole tree brings the rest of the family's places into
    // play — the one nobody has looked up yet is offered, not silently skipped.
    await page.getByRole('button', { name: 'Whole tree' }).click();
    await expect(page.locator('.map-marker')).toHaveCount(1);
    await clearToasts(page);
    await page.getByRole('button', { name: 'Find 1 place on the map', exact: true }).click();
    await expect(page.locator('.map-marker')).toHaveCount(2, { timeout: 15000 });
    expect(asked).toEqual(['Kolín', 'Beroun']);

    // Consent already given, so the second lookup went ahead without re-asking.
    await expect(page.locator('#confirm-ok-btn')).toBeHidden();

    // Back to the view: Beroun keeps its coordinates but is out of scope.
    await page.getByRole('button', { name: 'This view' }).click();
    await expect(page.locator('.map-marker')).toHaveCount(1);
});
