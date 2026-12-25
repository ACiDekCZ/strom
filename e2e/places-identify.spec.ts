import { test, expect, Page, Locator } from '@playwright/test';
import { openApp, reloadApp, seedSetting, seedTree } from './helpers.js';
import { fakeBridge, fakePlaces, openResearch, poll, researchGed, HEAD, FakeBridge, FakePlaces } from './research-bridge.js';

/**
 * Place identification in the Places dialog (spec 034 §1–§3, §5; DEV
 * mista-dohledani §1–§4, §9): each place's state and the source of its
 * location from the research's `GET /places` and the app's own check, the
 * summary with its chips by whose turn it is and the list's groups, Look up
 * for a row (AI badge; Undo takes it out of the queue again), a selection,
 * "Look up all off the map" after its preview, a refusal of the bridge, "Why
 * here", "Keep" on a suspicious location, and no research step without the
 * research here or on a phone (one sentence in the steps). Invented places
 * and people (the Brindak family).
 */

const L1 = 'L0001';
const L2 = 'L0002';

/** The tree's place key (placeKey): no accents, lowercase, dots and commas as spaces. */
const key = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[.,;]/g, ' ').replace(/\s+/g, ' ').trim();

/** One person of the research with a birth and a death (year, place). */
function person(id: string, first: string, birth: [number, string], death?: [number, string]): string[] {
    return [
        `0 @${id}@ INDI`, `1 NAME ${first} /Brindak/`, '1 SEX M', `1 REFN ${id}`, '2 TYPE strom-research',
        '1 BIRT', `2 DATE ${birth[0]}`, `2 PLAC ${birth[1]}`,
        ...(death ? ['1 DEAT', `2 DATE ${death[0]}`, `2 PLAC ${death[1]}`] : []),
    ];
}

/**
 * The Brindak family around 1860–1885: Lhota, Lhotínek and Lhotov close
 * together (Lhotov placed by hand), Jinov far away (the app's check marks it),
 * Horní Lhota and three houses of Lhoták without a location, H. Lhota queued in
 * the research, Łotów not identified by it.
 */
const GED = researchGed(HEAD, [
    ...person('P0004', 'Zorbin', [1860, 'Lhota'], [1878, 'Lhotínek']),
    ...person('P0005', 'Quilla', [1865, 'Lhotov'], [1875, 'Jinov']),
    ...person('P0006', 'Yarek', [1870, 'Horní Lhota'], [1880, 'Łotów']),
    ...person('P0007', 'Orvel', [1868, 'H. Lhota'], [1885, 'Lhoták čp. 3']),
    ...person('P0008', 'Myrtan', [1872, 'Lhoták čp. 5'], [1890, 'Lhoták čp. 7']),
]);

const LHOTA = { lat: 49.6, lon: 15.4 };

/** The research's places: Lhota identified by it (with a former name), Łotów not identified, H. Lhota queued. */
function placesReply(): Record<string, unknown> {
    return {
        rev: 'p1',
        places: {
            [L1]: {
                name: 'Lhota', names: [{ name: 'Lhotau', lang: 'de', to: 1945 }], country: 'CZ', district: 'Jinov',
                coords: LHOTA, state: 'identified', by: 'research', at: '2026-10-20',
                why: 'The parish of Lhota keeps the records of the family.',
                source: { title: 'Parish register Lhota 1850–1890', url: 'https://example.org/lhota' },
                forms: ['Lhota'], facts: 1, persons: 1,
            },
            // The bridge's own shape: the reason as `why` (+ `needs`); the older `unlocated: "<reason>"` is in places-map-person.
            [L2]: { name: 'Łotów', state: 'unlocated', why: 'Three villages of this name in the region.', needs: 'The parish of the record.', forms: ['Łotów'] },
        },
        forms: { 'H. Lhota': { state: 'queued' } },
        queue: { queued: 1, running: 0 },
        counts: { offMap: 5, placed: 4, proposed: 0, unlocated: 1 },
    };
}

/**
 * A bridge that keeps the queue as the research does: queued forms come back
 * as `queued` in the next `/places`, cancelled ones go.
 */
function livePlaces(): FakePlaces {
    const p = fakePlaces({ reply: placesReply() });
    p.identifyReply = (body) => {
        const forms = (p.reply.forms ?? {}) as Record<string, unknown>;
        const asked = Array.isArray(body.forms) ? body.forms as string[] : [];
        if (body.do === 'cancel') {
            for (const f of asked) delete forms[f];
            p.reply = { ...p.reply, rev: `p${p.identify.length + 1}`, forms };
            return { status: 200, body: { ok: true, queued: 0, cancelled: asked.length, skipped: [] } };
        }
        const take = asked;
        for (const f of take) if (f !== 'Łotów') forms[f] = { state: 'queued' };
        p.reply = { ...p.reply, rev: `p${p.identify.length + 1}`, forms };
        return { status: 200, body: { ok: true, queued: take.length, skipped: [] } };
    };
    return p;
}

/** The research tree with its places, the bridge announcing place identification (or not: `features`). */
async function research(page: Page, opts: { features?: string[] } = {}): Promise<FakeBridge> {
    const b = await fakeBridge(page, {
        features: opts.features ?? ['places.identify'],
        treeGed: GED,
        places: livePlaces(),
    });
    await openResearch(page, { ged: GED });
    await poll(page);
    await setGeos(page);
    return b;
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

const modal = (page: Page): Locator => page.locator('#places-modal');
const row = (page: Page, name: string): Locator => modal(page).locator(`.place-row[data-key="${key(name)}"]`);
const chip = (page: Page, f: string): Locator => modal(page).locator(`.places-chip[data-filter="${f}"]`);
const toast = (page: Page): Locator => page.locator('.toast');
const shownKeys = (page: Page): Promise<string[]> => page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('#places-modal .place-row[data-key]')]
        .filter(r => r.offsetParent !== null).map(r => r.dataset.key ?? ''));
/** A label's own words, without the hidden ", AI" and the badge. */
const words = (l: Locator): Promise<string> => l.evaluate(el => {
    const c = el.cloneNode(true) as HTMLElement;
    c.querySelectorAll('.research-open-sr, .research-ai-badge, .research-open-mark').forEach(x => x.remove());
    return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
});
/** A research action asked through the bridge: the AI badge alone, no terminal mark (§4). */
async function aiAlone(l: Locator): Promise<void> {
    await expect(l.locator('.research-ai-badge')).toHaveCount(1);
    await expect(l.locator('.research-open-mark')).toHaveCount(0);
}
const turns = (page: Page): Promise<string[][]> => modal(page).locator('.places-list > .places-turn').evaluateAll(hs => hs
    .filter(h => !(h as HTMLElement).hidden)
    .map(h => [(h as HTMLElement).dataset.turn ?? '', h.querySelector('.places-turn-n')?.textContent ?? '']));
const open = (page: Page): Promise<void> => page.evaluate(() => window.Strom.UI.showPlacesManager(undefined, undefined, 'tree'));

/** The dialog open with the research's places read. */
async function openLive(page: Page, b: FakeBridge): Promise<void> {
    await open(page);
    await expect(modal(page)).toBeVisible();
    await expect.poll(() => b.places!.reads).toBeGreaterThan(0);
    await expect(row(page, 'Łotów')).toHaveAttribute('data-state', 'undet');
}

test.describe('place identification in the Places dialog', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('the states from the research and the app\'s check: state and source badges, the chips and groups by whose turn, a chip filters and lets go', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);

        await expect(row(page, 'Lhota')).toHaveAttribute('data-state', 'placed');
        // The state and the source side by side (§1, §2): On the map · Identified by the research.
        await expect(row(page, 'Lhota').locator('.place-pin-state .place-state')).toContainText('On the map');
        await expect(row(page, 'Lhota').locator('.place-origin[data-origin="research"]')).toContainText('Identified by the research');
        await expect(row(page, 'Lhota').locator('.place-pin-label')).toContainText('Lhota, Jinov District, Czechia');
        await expect(row(page, 'Lhota').locator('.place-pin-label')).not.toContainText('⌖');
        await expect(row(page, 'Lhotínek').locator('.place-origin[data-origin="map"]')).toHaveText(/Map \(OpenStreetMap\)/);
        await expect(row(page, 'Lhotínek').locator('.place-sure')).toHaveText('The map picked it by itself by the name; nobody confirmed it.');
        await expect(row(page, 'Lhotov').locator('.place-origin[data-origin="hand"]')).toHaveText(/Placed by hand/);
        await expect(row(page, 'Lhotov').locator('.place-sure')).toHaveText(/Nothing overwrites a location set by hand\.$/);
        await expect(row(page, 'H. Lhota')).toHaveAttribute('data-state', 'queued');
        await expect(row(page, 'H. Lhota').locator('.place-state')).toContainText('Queued in the research');
        await expect(row(page, 'Łotów').locator('.place-state')).toContainText('Not identified');
        await expect(row(page, 'Łotów').locator('.place-pin-text')).toHaveText('Three villages of this name in the region.');
        // The app's own check: Jinov lies far from the family's other places; its location has no source kept (D3).
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
        await expect(row(page, 'Jinov')).toHaveClass(/is-check/);
        await expect(row(page, 'Jinov').locator('.place-state')).toContainText('Suspicious location');
        await expect(row(page, 'Jinov').locator('.place-origin[data-origin="unknown"]')).toHaveText('Source of the location unknown');
        await expect(row(page, 'Jinov').locator('.place-sure')).toHaveText('An older location: it is not known who picked it; nobody confirmed it.');
        await expect(row(page, 'Jinov').locator('.place-pin-text:not(.place-sure)'))
            .toHaveText(/^\d+ km from the other places of the Brindak family in 1860–1878\. Possibly another place of the same name\.$/);
        await expect(row(page, 'Horní Lhota')).toHaveAttribute('data-state', 'none');
        await expect(row(page, 'Horní Lhota').locator('.place-state')).toContainText('Not looked up yet');

        // By state: to decide (suspicious, not identified), not looked up, at the research, done.
        expect(await shownKeys(page)).toEqual(['jinov', 'łotow', 'horni lhota', 'h lhota', 'lhota', 'lhotinek', 'lhotov']);
        expect(await turns(page)).toEqual([['decide', '2'], ['none', '4'], ['research', '1'], ['done', '3']]);
        const heads = modal(page).locator('.places-list > .places-turn');
        await expect(heads.locator('.places-turn-head')).toHaveText(['Waiting for a decision2', 'Not looked up4', 'Waiting for the research1', 'Done3']);
        await expect(heads.nth(0).locator('.places-turn-sub')).toHaveText('The map or the research found no sure location. A person decides.');
        await expect(heads.nth(1).locator('.places-turn-sub')).toHaveText('Nobody has looked yet.');
        await expect(heads.nth(2).locator('.places-turn-sub > span').first()).toHaveText('Starts at the next run of the research.');
        await expect(heads.nth(3).locator('.places-turn-sub')).toHaveCount(0);

        // The summary: all places, the four chips by whose turn with their counts.
        await expect(modal(page).locator('.places-total')).toHaveText('10 places');
        const counts = await modal(page).locator('.places-chip').evaluateAll(cs => cs.map(c =>
            [(c as HTMLElement).dataset.filter, c.querySelector('.places-chip-n')?.textContent]));
        expect(counts).toEqual([['decide', '2'], ['research', '1'], ['none', '4'], ['done', '3']]);
        await expect(modal(page).locator('.places-chip')).toContainText(['To decide', 'At the research', 'Not looked up', 'Done']);
        // No context line over the list any more, no intro sentence.
        await expect(modal(page).locator('.places-context, .places-intro')).toHaveCount(0);

        // A chip: only its places and its own heading; again: the whole list.
        await chip(page, 'decide').click();
        await expect(chip(page, 'decide')).toHaveAttribute('aria-pressed', 'true');
        await expect.poll(() => shownKeys(page)).toEqual(['jinov', 'łotow']);
        expect(await turns(page)).toEqual([['decide', '2']]);
        await chip(page, 'decide').click();
        await expect(chip(page, 'decide')).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => shownKeys(page)).toHaveLength(7);
        expect(await turns(page)).toHaveLength(4);

        // "Not looked up": the houses of Lhoták open in their group.
        await chip(page, 'none').click();
        await expect.poll(() => shownKeys(page)).toEqual(['horni lhota', 'lhotak cp 3', 'lhotak cp 5', 'lhotak cp 7']);
        expect(await turns(page)).toEqual([['none', '4']]);
        // Another chip takes its place.
        await chip(page, 'research').click();
        await expect(chip(page, 'none')).toHaveAttribute('aria-pressed', 'false');
        await expect.poll(() => shownKeys(page)).toEqual(['h lhota']);
        expect(await turns(page)).toEqual([['research', '1']]);
        await chip(page, 'done').click();
        await expect.poll(() => shownKeys(page)).toEqual(['lhota', 'lhotinek', 'lhotov']);
        expect(await turns(page)).toEqual([['done', '3']]);
    });

    test('Look up in the research on a row (AI badge): queued with a toast; Undo takes it out of the queue again', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Horní Lhota');
        expect(await words(r.locator('.place-look'))).toBe('Look up in the research');
        await aiAlone(r.locator('.place-look'));
        // A place with a location: Check in the research, the AI badge alone too.
        expect(await words(row(page, 'Lhotínek').locator('.place-check'))).toBe('Check in the research');
        await aiAlone(row(page, 'Lhotínek').locator('.place-check'));
        await r.locator('.place-look').click();
        await expect.poll(() => b.places!.identify).toEqual([{ do: 'queue', forms: ['Horní Lhota'] }]);
        await expect(r).toHaveAttribute('data-state', 'queued');
        await expect(r.locator('.place-state')).toContainText('Queued in the research');
        await expect(r.locator('.place-unqueue')).toBeVisible();
        await expect(toast(page)).toContainText('1 place queued for the research.');
        // The heading of the research's group counts both queued places.
        await expect.poll(() => turns(page)).toContainEqual(['research', '2']);

        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await expect.poll(() => b.places!.identify.at(-1)).toEqual({ do: 'cancel', forms: ['Horní Lhota'] });
        await expect(toast(page)).toContainText('Removed from the queue.');
        await expect(r).toHaveAttribute('data-state', 'none');
        await expect(r.locator('.place-look')).toBeVisible();
    });

    test('a selection: two places, a group head (mixed, then whole); Look up selected sends their texts', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        const select = modal(page).locator('.places-select-btn');
        await select.click();
        await expect(select).toHaveAttribute('aria-pressed', 'true');
        await expect(select).toHaveText('Done');
        const bar = modal(page).locator('.places-selbar');
        await expect(bar).toBeVisible();
        await expect(modal(page).locator('.places-footer')).toBeHidden();

        await row(page, 'Łotów').locator('.place-select').click();
        await row(page, 'Jinov').locator('.place-select').click();
        await expect(bar.locator('.places-selbar-count')).toHaveText('2 selected');
        expect(await words(bar.locator('.places-selbar-look'))).toBe('Look up selected (2)');
        await aiAlone(bar.locator('.places-selbar-look'));
        // Jinov has a location: it can be checked too; Łotów cannot.
        expect(await words(bar.locator('.places-selbar-check'))).toBe('Check selected (1)');
        await aiAlone(bar.locator('.places-selbar-check'));

        // One house of Lhoták: its group's head is mixed; the head takes the whole group.
        const group = modal(page).locator(`.place-group[data-town="${key('Lhoták')}"]`);
        await group.locator('.place-caret').first().click();
        await row(page, 'Lhoták čp. 3').locator('.place-select').click();
        const head = group.locator('.place-group-title .place-select');
        await expect(head).toHaveAttribute('aria-checked', 'mixed');
        await head.click();
        await expect(head).toHaveAttribute('aria-checked', 'true');
        await expect(row(page, 'Lhoták čp. 5').locator('.place-select')).toHaveAttribute('aria-checked', 'true');
        await expect(bar.locator('.places-selbar-count')).toHaveText('5 selected');
        await expect.poll(() => words(bar.locator('.places-selbar-look'))).toBe('Look up selected (5)');

        await bar.locator('.places-selbar-look').click();
        await expect.poll(() => b.places!.identify).toHaveLength(1);
        const sent = b.places!.identify[0];
        expect(sent.do).toBe('queue');
        expect([...(sent.forms as string[])].sort()).toEqual(['Jinov', 'Lhoták čp. 3', 'Lhoták čp. 5', 'Lhoták čp. 7', 'Łotów'].sort());
        expect(sent.check).toBeUndefined();
        await expect(toast(page)).toContainText('5 places queued for the research.');
        // The selection ends; the footer is back.
        await expect(select).toHaveAttribute('aria-pressed', 'false');
        await expect(bar).toBeHidden();
        await expect(row(page, 'Lhoták čp. 5')).toHaveAttribute('data-state', 'queued');
    });

    test('Look up selected works from the click until the bridge answers; a second click queues nothing more (B150)', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        await modal(page).locator('.places-select-btn').click();
        const bar = modal(page).locator('.places-selbar');
        await row(page, 'Łotów').locator('.place-select').click();
        let release = (): void => undefined;
        const held = new Promise<void>(r => { release = r; });
        let asked = 0;
        await page.route(u => u.pathname.endsWith('/places/identify'), async (route) => { asked++; await held; await route.fallback(); });
        const look = bar.locator('.places-selbar-look');
        await look.click();
        await expect(look).toHaveAttribute('data-busy', 'busy');
        await expect(look).toContainText('Sending…');
        await look.click({ force: true });
        await expect.poll(() => asked).toBe(1);
        release();
        await expect(toast(page)).toContainText('1 place queued for the research.');
        expect(b.places!.identify).toHaveLength(1);
    });

    test('⋯ Look up all off the map: the preview first, then Queue', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        await modal(page).locator('.places-more-btn').click();
        const menu = modal(page).locator('.places-more');
        await expect(menu).toBeVisible();
        const look = menu.locator('[data-bulk="look"]');
        expect(await words(look.locator('.places-more-title'))).toBe('Look up all off the map (5)');
        expect(await words(menu.locator('[data-bulk="check"] .places-more-title'))).toBe('Check all locations (4)');
        for (const item of await menu.locator('.places-more-item.is-research').all()) await aiAlone(item);
        await look.click();
        await expect(menu).toBeHidden();

        const preview = modal(page).locator('.places-bulk[data-bulk="look"]');
        await expect(preview.locator('.places-bulk-head')).toHaveText('Look up 5 places not on the map in the research');
        // "?" ends the preview's heading row: looking up places off the map in the research (A6.5.2).
        const mark = preview.locator('.places-bulk-headrow > .help-mark');
        await expect(mark).toHaveAttribute('title', 'How it works: Looking up places in the research (A6.5.2)');
        await mark.click();
        await expect(page.locator('.help-rule[data-rule="A6.5.2"]')).toHaveClass(/is-target/);
        await page.keyboard.press('Escape');
        await expect(page.locator('.help-overlay')).toHaveCount(0);
        await expect(preview).toBeVisible();
        await expect(preview.locator('.places-bulk-line > span:last-child')).toHaveText([
            'Queued: 4 without location, 1 not identified, again.',
            'Skipped: 1 already in the research.',
        ]);
        await expect(preview.locator('.places-bulk-note')).toContainText('Nothing runs or costs anything now.');
        // Nothing is sent before Queue; Queue says "Sending…" while the bridge answers, a double click queues once.
        expect(b.places!.identify).toEqual([]);
        const go = preview.locator('.places-bulk-go');
        await aiAlone(go);
        await go.evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
        await expect.poll(() => b.places!.identify).toHaveLength(1);
        const sent = b.places!.identify[0];
        expect(sent).toEqual({ do: 'queue', forms: expect.any(Array) });
        expect([...sent.forms as string[]].sort()).toEqual(['Horní Lhota', 'Lhoták čp. 3', 'Lhoták čp. 5', 'Lhoták čp. 7', 'Łotów'].sort());
        await expect(toast(page)).toContainText('5 places queued for the research.');
        await expect(modal(page).locator('.places-bulk')).toHaveCount(0);
        await expect(row(page, 'Horní Lhota')).toHaveAttribute('data-state', 'queued');
    });

    for (const scope of ['view', 'tree'] as const) {
        test(`Look up all and Check all send the places the preview counts, no more: ${scope}`, async ({ page }) => {
            const b = await research(page);
            // In view: Yarek (both places off the map), then Quilla (both on it); the whole tree has five off it, four on it.
            for (const [kind, first, said] of [['look', 'Yarek', scope === 'view' ? 2 : 5], ['check', 'Quilla', scope === 'view' ? 2 : 4]] as const) {
                await page.evaluate(async ({ scope, first }) => {
                    const S = window.Strom;
                    S.UI.closePlacesManager();
                    const p = S.DataManager.getAllPersons().find(x => x.firstName === first)!;
                    await S.TreeRenderer.setFocus(p.id);
                    S.UI.showPlacesManager(undefined, undefined, scope as never);
                }, { scope, first });
                await expect.poll(() => b.places!.reads).toBeGreaterThan(0);
                await modal(page).locator('.places-more-btn').click();
                const item = modal(page).locator(`.places-more [data-bulk="${kind}"]`);
                await expect(item.locator('.places-more-title')).toContainText(`(${said})`);
                await item.click();
                const before = b.places!.identify.length;
                await modal(page).locator(`.places-bulk[data-bulk="${kind}"] .places-bulk-go`).click();
                await expect.poll(() => b.places!.identify.length).toBe(before + 1);
                const body = b.places!.identify[before];
                expect(body.all).toBeUndefined();
                expect(new Set(body.forms as string[]).size).toBe(said);
                await expect(modal(page).locator('.places-bulk')).toHaveCount(0);
            }
        });
    }

    test('a busy research answers after 17 s: from 15 s a line says so, then the places are said as queued', async ({ page }) => {
        test.setTimeout(60_000);
        const b = await research(page);
        await openLive(page, b);
        await page.route(u => u.pathname.endsWith('/places/identify'), async (route) => {
            await new Promise(r => setTimeout(r, 17_000));
            await route.fallback();
        });
        await page.evaluate(() => window.Strom.UI.openPlacesBulk('look'));
        const go = modal(page).locator('.places-bulk-go');
        await go.click();
        await expect(go).toHaveAttribute('data-busy', 'busy');
        const line = modal(page).locator('.busy-msg');
        await expect(line).toHaveText('The research is busy, waiting for its confirmation', { timeout: 17_000 });
        await expect(line).not.toHaveClass(/is-err/);
        await expect(go).toHaveAttribute('data-busy', 'busy');
        await expect(toast(page)).toContainText('5 places queued for the research.');
        await expect(line).toHaveCount(0);
        expect(b.places!.identify).toHaveLength(1);
    });

    test('the bridge refuses (503 busy): the sentence under the row says why with Try again, the place stays as it was', async ({ page }) => {
        const b = await research(page);
        b.places!.identifyReply = () => ({ status: 503, body: { error: 'The research is busy.', code: 'research.busy' } });
        await openLive(page, b);
        const r = row(page, 'Horní Lhota');
        // A double click asks once.
        await r.locator('.place-look').evaluate((el: HTMLButtonElement) => { el.click(); el.click(); });
        await expect.poll(() => b.places!.identify).toHaveLength(1);
        const msg = modal(page).locator('.busy-msg.is-err');
        await expect(msg).toContainText('Cannot queue now: the research is busy.');
        await expect(msg.locator('.busy-msg__retry')).toHaveText('Try again');
        await expect(r).toHaveAttribute('data-state', 'none');
        await expect(r.locator('.place-look')).toBeVisible();
        expect(b.places!.identify).toHaveLength(1);
        // Try again asks again (the bridge answers now).
        b.places!.identifyReply = undefined;
        await msg.locator('.busy-msg__retry').click();
        await expect.poll(() => b.places!.identify).toHaveLength(2);
        expect(b.places!.identify[1]).toEqual(b.places!.identify[0]);
        await expect(msg).toHaveCount(0);
    });

    test('Why here: today, earlier, who, why and the source of a place the research identified', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Lhota');
        const toggle = r.locator('.place-why-toggle');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(toggle).toHaveText('Hide');
        const why = r.locator('.place-why');
        await expect(why).toBeVisible();
        await expect(why.locator('.place-why-k')).toHaveText(['Today', 'Earlier', 'Who', 'Why', 'Source']);
        await expect(why.locator('[data-kind="today"]')).toHaveText('Lhota, Jinov District, Czechia');
        await expect(why.locator('[data-kind="before"]')).toHaveText('Lhotau (until 1945)');
        await expect(why.locator('[data-kind="who"] .place-origin[data-origin="research"]')).toBeVisible();
        await expect(why.locator('[data-kind="why"]')).toHaveText('The parish of Lhota keeps the records of the family.');
        await expect(why.locator('[data-kind="source"]')).toContainText('Parish register Lhota 1850–1890');
        await expect(why.locator('[data-kind="source"] a')).toHaveAttribute('href', 'https://example.org/lhota');
        // Closed again.
        await toggle.click();
        await expect(why).toBeHidden();
        await expect(toggle).toHaveText('Why here ▾');
    });

    test('Keep on a suspicious location: the mark goes, the location stays; Undo brings the mark back', async ({ page }) => {
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Jinov');
        await expect(r.locator('.place-keep')).toHaveText('Keep');
        await r.locator('.place-keep').click();
        await expect(r).toHaveAttribute('data-state', 'placed');
        await expect(r).not.toHaveClass(/is-check/);
        // Łotów alone is left to decide; Jinov is done, kept by a person.
        await expect(chip(page, 'decide').locator('.places-chip-n')).toHaveText('1');
        await expect(chip(page, 'done').locator('.places-chip-n')).toHaveText('4');
        await expect(r.locator('.place-sure')).toHaveText('Kept by a person after the check.');
        const geo = await page.evaluate(() => window.Strom.DataManager.getData().places?.jinov);
        expect(geo).toMatchObject({ lat: 50.3, lon: 16.9, label: 'Jinov' });
        expect(typeof geo?.keptAt).toBe('string');

        await page.evaluate(() => window.Strom.UI.performUndo());
        await expect.poll(() => page.evaluate(() => window.Strom.DataManager.getData().places?.jinov?.keptAt)).toBeUndefined();
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
        await expect(chip(page, 'decide').locator('.places-chip-n')).toHaveText('2');
    });

    test('Check: the location as it stands on the small map among the tree\'s places, before Keep or Change; only a place with a location', async ({ page }) => {
        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
        await seedSetting(page, 'mapTiles', true);
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Jinov');
        // Only Jinov is in Check with a location: the one toggle, beside Keep and Change.
        await expect(modal(page).locator('.place-checkmap-toggle')).toHaveCount(1);
        await expect(row(page, 'Horní Lhota').locator('.place-checkmap-toggle')).toHaveCount(0);
        await expect(row(page, 'Lhota').locator('.place-checkmap-toggle')).toHaveCount(0);
        const toggle = r.locator('.place-pin-acts .place-checkmap-toggle');
        await expect(r.locator('.place-pin-acts button').first()).toHaveText('Keep');
        // ⌖ is the map's mark only (§1): not on Show on the map.
        await expect(r.locator('.place-pin-acts button').last()).toHaveText('Show on the map');
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        await expect(r.locator('.place-check-map')).toHaveCount(0);

        await toggle.click();
        await expect(toggle).toHaveText('Hide the map');
        await expect(toggle).toHaveAttribute('aria-expanded', 'true');
        await expect(toggle).toBeFocused();
        const map = r.locator('.place-check-map');
        await expect(map).toBeVisible();
        await expect(map).toHaveAttribute('aria-label', 'The location on a map');
        await expect(map.locator('.place-mini-legend')).toHaveText([/Jinov/, 'the tree’s other places']);
        // The location now (ochre point) and the tree's other located places (Lhota, Lhotínek, Lhotov) as grey dots.
        const now = map.locator('.place-mini-marks .place-mini-pin.is-now');
        await expect(now).toHaveCount(1);
        await expect(now).toHaveAttribute('title', 'Jinov');
        await expect(map.locator('.place-mini-marks .place-mini-dot')).toHaveCount(3);
        await expect.poll(() => map.locator('.map-tile').count()).toBeGreaterThan(0);
        // Jinov lies east and north of the family's places: the point stands right of every dot, inside the map.
        const at = await map.evaluate(el => {
            const box = el.querySelector('.place-mini-map')!.getBoundingClientRect();
            const c = (e: Element): { x: number; y: number } => { const b = e.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
            return { box: { l: box.left, r: box.right, t: box.top, b: box.bottom }, now: c(el.querySelector('.is-now')!), dots: [...el.querySelectorAll('.place-mini-dot:not(.is-legend)')].map(c) };
        });
        expect(at.now.x).toBeGreaterThan(Math.max(...at.dots.map(d => d.x)));
        expect(at.now.y).toBeLessThan(Math.min(...at.dots.map(d => d.y)));
        for (const p of [at.now, ...at.dots]) {
            expect(p.x).toBeGreaterThanOrEqual(at.box.l);
            expect(p.x).toBeLessThanOrEqual(at.box.r);
            expect(p.y).toBeGreaterThanOrEqual(at.box.t);
            expect(p.y).toBeLessThanOrEqual(at.box.b);
        }
        // Nothing decided by opening it: still Check, the location unchanged.
        await expect(r).toHaveAttribute('data-state', 'check');
        expect(await page.evaluate(() => window.Strom.DataManager.getData().places?.jinov)).toMatchObject({ lat: 50.3, lon: 16.9 });

        // A redraw of the dialog keeps it open; Hide closes it.
        await page.evaluate(() => window.Strom.UI.refreshPlacesManager());
        await expect(row(page, 'Jinov').locator('.place-check-map .place-mini-marks .place-mini-pin.is-now')).toHaveCount(1);
        await row(page, 'Jinov').locator('.place-checkmap-toggle').click();
        await expect(row(page, 'Jinov').locator('.place-check-map')).toHaveCount(0);
        await expect(row(page, 'Jinov').locator('.place-checkmap-toggle')).toHaveText('Show on the map');

        // Keep after looking: the mark goes and the toggle with it.
        await row(page, 'Jinov').locator('.place-checkmap-toggle').click();
        await row(page, 'Jinov').locator('.place-keep').click();
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'placed');
        await expect(modal(page).locator('.place-checkmap-toggle, .place-check-map')).toHaveCount(0);
    });

    test('a place the research confirmed live at the same spot: Confirmed by the research, not suspicious; a district named with its title gets no second one', async ({ page }) => {
        const b = await research(page);
        const reply = b.places!.reply;
        b.places!.reply = {
            ...reply,
            places: {
                ...(reply.places as Record<string, unknown>),
                L0003: {
                    name: 'Jinov', district: 'okresní hejtmanství Jinov', country: 'CZ',
                    coords: { lat: 50.3003, lon: 16.9 }, state: 'identified', by: 'research', at: '2026-10-21', verified: '2026-10-22',
                    forms: ['Jinov'], facts: 1, persons: 1,
                },
            },
        };
        await openLive(page, b);
        const r = row(page, 'Jinov');
        await expect(r).toHaveAttribute('data-state', 'verified');
        await expect(r).not.toHaveClass(/is-check/);
        await expect(r.locator('.place-keep')).toHaveCount(0);
        await expect(r.locator('.place-state')).toContainText('Confirmed by the research');
        // Only Łotów is left to decide.
        await expect(chip(page, 'decide').locator('.places-chip-n')).toHaveText('1');
        await expect(r.locator('.place-pin-label')).toContainText('Jinov, okresní hejtmanství Jinov, Czechia');
    });

    test('a research without place identification: the states, but no research action, Select or ⋯; step 2 says why, once', async ({ page }) => {
        const b = await research(page, { features: [] });
        await open(page);
        await expect(modal(page)).toBeVisible();
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
        await expect(row(page, 'Horní Lhota')).toHaveAttribute('data-state', 'none');
        await expect(modal(page).locator('.is-research')).toHaveCount(0);
        await expect(modal(page).locator('.place-look, .place-check, .places-select-btn, .places-more-btn, .place-select')).toHaveCount(0);
        expect(b.places!.reads).toBe(0);
        // The research cannot look them up yet: one sentence, at step 2 of the steps, nowhere in the rows (§9).
        const old = 'This version of the research does not look up places yet; the states of places from the research are shown.';
        await expect(modal(page).locator('.places-steps > li')).toHaveCount(3);
        await expect(modal(page).locator('.places-steps > li').nth(1).locator('.places-step-note')).toHaveText(old);
        await expect(modal(page).getByText(old)).toHaveCount(1);
        await expect(modal(page).locator('.places-list')).not.toContainText(old);
    });
});

test('a tree without a research: no research action, Select or ⋯, two steps; the app\'s check still marks', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openApp(page);
    await seedTree(page, {
        a: { firstName: 'Zorbin', lastName: 'Brindak', birthDate: '1860', birthPlace: 'Lhota', deathDate: '1878', deathPlace: 'Lhotínek' },
        b: { firstName: 'Quilla', lastName: 'Brindak', birthDate: '1865', birthPlace: 'Lhotov', deathDate: '1875', deathPlace: 'Jinov' },
        c: { firstName: 'Yarek', lastName: 'Brindak', birthDate: '1870', birthPlace: 'Horní Lhota' },
    } as never, 'Brindak');
    await setGeos(page);
    await open(page);
    await expect(modal(page)).toBeVisible();
    await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
    await expect(row(page, 'Horní Lhota').locator('.place-find')).toBeVisible();
    await expect(modal(page).locator('.is-research, .place-look, .place-check, .research-ai-badge')).toHaveCount(0);
    await expect(modal(page).locator('.places-select-btn, .places-more-btn, .place-select')).toHaveCount(0);
    // Without a research no chip "At the research".
    expect(await modal(page).locator('.places-chip').evaluateAll(cs => cs.map(c => (c as HTMLElement).dataset.filter)))
        .toEqual(['decide', 'none', 'done']);
    // The steps: the map and a person, nothing about the research.
    await expect(modal(page).locator('.places-steps > li > .places-step-g')).toHaveText(['⌖', '✛']);
    await expect(modal(page).locator('.places-steps')).not.toContainText('research');
});

/** A phone, upright and sideways: the research is on the computer; no research action, step 2 says why, nothing wider than the screen. */
for (const size of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
    test(`a phone at ${size.width}×${size.height}: no research action, no horizontal scroll`, async ({ page }) => {
        await page.setViewportSize(size);
        const b = await research(page);
        await open(page);
        await expect(modal(page)).toBeVisible();
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
        // Why the research's actions are not here: one sentence, at step 2 (§9).
        const away = 'Look up and check work on the computer where the research runs; questions can be answered from here too, in Waiting.';
        await expect(modal(page).locator('.places-steps > li').nth(1).locator('.places-step-note')).toHaveText(away);
        await expect(modal(page).getByText(away)).toHaveCount(1);
        // Upright the steps stand open the first time; sideways they are folded (§10).
        await expect(modal(page).locator('.places-steps')).toBeVisible({ visible: size.width < size.height });
        await expect(modal(page).locator('.is-research')).toHaveCount(0);
        await expect(modal(page).locator('.place-look, .place-check, .places-select-btn, .places-more-btn, .place-select')).toHaveCount(0);
        expect(b.places!.identify).toEqual([]);
        // Why here opens inside the row.
        await row(page, 'Lhota').locator('.place-why-toggle').click();
        await expect(row(page, 'Lhota').locator('.place-why')).toBeVisible();
        // The location to check on the small map, inside the row.
        await row(page, 'Jinov').locator('.place-checkmap-toggle').click();
        await expect(row(page, 'Jinov').locator('.place-check-map .place-mini-marks .place-mini-pin.is-now')).toBeVisible();
        const box = await page.evaluate(() => {
            const content = document.querySelector('#places-modal .modal-content') as HTMLElement;
            const rows = [...document.querySelectorAll<HTMLElement>('#places-modal .place-row[data-key]')].filter(r => r.offsetParent !== null);
            const over = Math.max(0, ...rows.flatMap(r => [...r.querySelectorAll<HTMLElement>('*')])
                .filter(el => el.offsetParent !== null)
                .map(el => el.getBoundingClientRect().right - window.innerWidth));
            return {
                content: content.scrollWidth - content.clientWidth,
                page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                over,
            };
        });
        expect(box.content).toBeLessThanOrEqual(0);
        expect(box.page).toBeLessThanOrEqual(0);
        expect(box.over).toBeLessThanOrEqual(0);
    });
}

// ==================== WHOSE TURN, THE STEPS, A PICK, NOT FOUND (DEV mista-dohledani §2, §3, §5, §9, §10) ====================

type Hit = { lat: string; lon: string; display_name: string; addresstype: string };
const LHOTKA: Hit = { lat: '49.62', lon: '15.44', display_name: 'Lhotka, okres Jinov, Česko', addresstype: 'village' };

/** Answer the map's geocoder here (never the real one): by the query, anything else finds nothing. Returns what was asked. */
async function stubGeocoder(page: Page, answers: Record<string, Hit[]>): Promise<string[]> {
    const asked: string[] = [];
    await page.route('**://nominatim.openstreetmap.org/**', route => {
        const q = new URL(route.request().url()).searchParams.get('q') ?? '';
        asked.push(q);
        void route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answers[q] ?? []) });
    });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    await page.route('**://tile.openstreetmap.org/**', route => route.fulfill({ status: 200, contentType: 'image/png', body: png }));
    await seedSetting(page, 'geocoding', true);
    return asked;
}

/** A search of the open row (its forms go out 1.1 s apart) has ended. */
const searchDone = (page: Page): Promise<void> => expect.poll(() => page.evaluate(() =>
    (window.Strom.UI as unknown as { placeSearchBusy: boolean }).placeSearchBusy), { timeout: 15_000 }).toBe(false);

/** The tree without a research: the Brindak family with Lhota, Lhotínek, Lhotov and Jinov on the map (Jinov suspicious). */
async function ownTree(page: Page, extra: Record<string, Record<string, unknown>> = {}): Promise<void> {
    await openApp(page);
    await seedTree(page, {
        a: { firstName: 'Zorbin', lastName: 'Brindak', birthDate: '1860', birthPlace: 'Lhota', deathDate: '1878', deathPlace: 'Lhotínek' },
        b: { firstName: 'Quilla', lastName: 'Brindak', birthDate: '1865', birthPlace: 'Lhotov', deathDate: '1875', deathPlace: 'Jinov' },
        ...extra,
    } as never, 'Brindak');
    await setGeos(page);
}

/** Nothing in the dialog wider than its box: the page, the dialog's body, each row, each state and source badge. */
async function overflow(page: Page): Promise<string[]> {
    return page.evaluate(() => {
        const out: string[] = [];
        const doc = document.documentElement;
        if (doc.scrollWidth > doc.clientWidth) out.push(`page ${doc.scrollWidth} > ${doc.clientWidth}`);
        const content = document.querySelector<HTMLElement>('#places-modal .modal-content')!;
        if (content.scrollWidth > content.clientWidth) out.push(`dialog ${content.scrollWidth} > ${content.clientWidth}`);
        for (const e of document.querySelectorAll<HTMLElement>('#places-modal .place-row, #places-modal .places-top, #places-modal .place-state, #places-modal .place-origin')) {
            if (!e.offsetParent) continue;
            if (e.scrollWidth > e.clientWidth + 1) out.push(`${e.className} ${e.closest<HTMLElement>('[data-key]')?.dataset.key ?? ''}: ${e.scrollWidth} > ${e.clientWidth}`);
        }
        return out;
    });
}

/** "Verify" is gone from Places (§2): not in the text, a title or a label (in Czech "Ověřit"; "Prověřit" stays). */
async function noVerify(page: Page): Promise<void> {
    const said = await modal(page).evaluate(el => [el.textContent ?? '',
        ...[...el.querySelectorAll('[title], [aria-label]')].flatMap(e => [e.getAttribute('title') ?? '', e.getAttribute('aria-label') ?? ''])].join(' | '));
    expect(said).not.toMatch(/Verif/);
    expect(said).not.toMatch(/(?<![Pp]r)[Oo]věř/);
}

for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const phone = size.width < 641;
    test.describe(`whose turn and the steps at ${size.width}×${size.height}`, () => {
        test.use({ viewport: size });

        test('the groups in their order, the four chips with counts, three steps open the first time, no "Verify", nothing overflows', async ({ page }) => {
            await stubGeocoder(page, {});
            const b = await research(page);
            await open(page);
            await expect(modal(page)).toBeVisible();
            if (!phone) await expect.poll(() => b.places!.reads).toBeGreaterThan(0);
            await expect(row(page, 'Łotów')).toHaveAttribute('data-state', 'undet');
            expect(await turns(page)).toEqual([['decide', '2'], ['none', '4'], ['research', '1'], ['done', '3']]);
            expect(await modal(page).locator('.places-chip').evaluateAll(cs => cs.map(c =>
                [(c as HTMLElement).dataset.filter, c.querySelector('.places-chip-n')?.textContent])))
                .toEqual([['decide', '2'], ['research', '1'], ['none', '4'], ['done', '3']]);

            // The steps: the map, the research (AI), a person; open the first time Places open on this device.
            const toggle = modal(page).locator('.places-steps-toggle');
            await expect(toggle).toHaveText(/^How a place gets onto the map/);
            await expect(toggle).toHaveAttribute('aria-expanded', 'true');
            const steps = modal(page).locator('.places-steps > li');
            await expect(steps).toHaveCount(3);
            await expect(steps.nth(0).locator('.places-step-g')).toHaveText('⌖');
            await expect(steps.nth(1).locator('.places-step-g .research-ai-badge')).toHaveText('AI');
            await expect(steps.nth(2).locator('.places-step-g')).toHaveText('✛');
            await expect(steps.nth(0)).toContainText('The map (OpenStreetMap) searches by name');
            await expect(modal(page).locator('.places-steps')).toBeVisible();
            expect(await page.evaluate(() => localStorage.getItem('strom.places.stepsOpen'))).toBe('seen');

            await noVerify(page);
            expect(await overflow(page)).toEqual([]);
            // Every row's "Why here" open: still inside.
            for (const t of await modal(page).locator('.place-why-toggle:visible').all()) await t.click();
            expect(await overflow(page)).toEqual([]);
            await noVerify(page);
        });

        test('without a research: two steps, three chips, no research action; the steps remembered on this device', async ({ page }) => {
            await stubGeocoder(page, {});
            await ownTree(page);
            await open(page);
            await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
            expect(await modal(page).locator('.places-chip').evaluateAll(cs => cs.map(c => (c as HTMLElement).dataset.filter)))
                .toEqual(['decide', 'done']);
            expect(await turns(page)).toEqual([['decide', '1'], ['done', '3']]);
            await expect(modal(page).locator('.research-ai-badge, .research-open-mark, .is-research, .place-look, .place-check, .places-select-btn, .places-more-btn')).toHaveCount(0);
            const toggle = modal(page).locator('.places-steps-toggle');
            const list = modal(page).locator('.places-steps');
            await expect(list.locator('> li > .places-step-g')).toHaveText(['⌖', '✛']);
            await expect(list.locator('> li').nth(1)).toContainText('picked from its results or placed by hand');
            // The first open: open.
            await expect(list).toBeVisible();
            await noVerify(page);
            expect(await overflow(page)).toEqual([]);

            // Folded by hand: kept on the device, folded at the next open.
            await toggle.click();
            await expect(list).toBeHidden();
            await expect(toggle).toHaveAttribute('aria-expanded', 'false');
            expect(await page.evaluate(() => localStorage.getItem('strom.places.stepsOpen'))).toBe('closed');
            await page.evaluate(() => window.Strom.UI.closePlacesManager());
            await open(page);
            await expect(list).toBeHidden();
            // Opened by hand: open at the next open.
            await toggle.click();
            await expect(list).toBeVisible();
            expect(await page.evaluate(() => localStorage.getItem('strom.places.stepsOpen'))).toBe('open');
            await page.evaluate(() => window.Strom.UI.closePlacesManager());
            await open(page);
            await expect(list).toBeVisible();
            // A redraw keeps them as they stand.
            await page.evaluate(() => window.Strom.UI.refreshPlacesManager());
            await expect(list).toBeVisible();
            // The choice is the device's, never the tree's.
            expect(JSON.stringify(await page.evaluate(() => window.Strom.DataManager.getData()))).not.toContain('stepsOpen');

            // Everything on the map (Jinov kept): folded on a computer, so they take no room; a phone keeps its choice.
            await row(page, 'Jinov').locator('.place-keep').click();
            await page.evaluate(() => window.Strom.UI.closePlacesManager());
            await open(page);
            await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'placed');
            await expect(list).toBeVisible({ visible: phone });
        });

        test('a result picked: On the map · Picked from the map, the sentence how sure, Undo says what was picked', async ({ page }) => {
            const asked = await stubGeocoder(page, { Lhotka: [LHOTKA] });
            await ownTree(page, { c: { firstName: 'Yarek', lastName: 'Brindak', birthDate: '1870', birthPlace: 'Lhotka' } });
            // Find on the map on the row searches at once.
            await open(page);
            const r = row(page, 'Lhotka');
            await expect(r).toHaveAttribute('data-state', 'none');
            await r.locator('.place-find').click();
            await expect(r.locator('.place-search-who')).toBeVisible();
            await expect(r.locator('.place-result')).toHaveCount(1, { timeout: 15_000 });
            expect(asked[0]).toBe('Lhotka');
            await r.locator('.place-result').click();
            await expect(page.locator('.toast', { hasText: 'Matched to Lhotka, okres Jinov, Česko' })).toBeVisible();
            await expect(page.locator('.undo-toast-msg, .toast')).toContainText(['picked from the map: Lhotka']);
            const picked = row(page, 'Lhotka');
            await expect(picked).toHaveAttribute('data-state', 'placed');
            await expect(picked.locator('.place-state')).toContainText('On the map');
            await expect(picked.locator('.place-origin[data-origin="pick"]')).toHaveText('⌖ Picked from the map');
            await expect(picked.locator('.place-sure')).toHaveText(/^Picked from the map's results on .+\.$/);
            expect(await page.evaluate(() => window.Strom.DataManager.getData().places?.lhotka?.origin)).toBe('pick');
            expect(await overflow(page)).toEqual([]);
        });

        test('Not found by the map: kept after a reload of the page, to decide, its ways without the research', async ({ page }) => {
            const asked = await stubGeocoder(page, {});
            await ownTree(page, { c: { firstName: 'Yarek', lastName: 'Brindak', birthDate: '1870', birthPlace: 'Lhotka' } });
            // Find on the map from the place's menu: opened on the place, its search runs at once (§7).
            await page.evaluate(() => window.Strom.UI.showPlacesManager('lhotka', undefined, 'tree', { run: true }));
            const r = row(page, 'Lhotka');
            const empty = r.locator('.place-empty');
            await expect(empty).toBeVisible({ timeout: 15_000 });
            await searchDone(page);
            expect(asked).toContain('Lhotka');
            // No research here: the map differently and a person, then the one mention of a research.
            await expect(empty.locator('.places-steps--empty > li > .places-step-g')).toHaveText(['⌖', '✛']);
            await expect(empty.locator('.place-empty-look, .research-ai-badge')).toHaveCount(0);
            await expect(empty.locator('.place-empty-research')).toContainText('What is a research ›');
            expect(await overflow(page)).toEqual([]);

            await reloadApp(page);
            await open(page);
            const again = row(page, 'Lhotka');
            await expect(again).toHaveAttribute('data-state', 'missed');
            await expect(again.locator('.place-state')).toContainText('Not found by the map');
            await expect(again.locator('.place-find')).toHaveText('Search differently');
            await expect(again.locator('.place-hand-open')).toHaveText('✛ Place by hand');
            await expect(again.locator('.place-look, .research-ai-badge')).toHaveCount(0);
            // To decide: with the suspicious Jinov under "Waiting for a decision".
            expect(await turns(page)).toEqual([['decide', '2'], ['done', '3']]);
            expect(await shownKeys(page)).toEqual(['jinov', 'lhotka', 'lhota', 'lhotinek', 'lhotov']);
            await noVerify(page);
            expect(await overflow(page)).toEqual([]);
        });
    });
}

// Czech and German (finding N1, N2 before 3.37.0-beta.1): the AI badge of step 2 on one line like ⌖ and ✛,
// the steps' texts aligned, and no "Ověřit" left, not even as the label of the app's check in "Why here".
for (const lang of [{ code: 'cs', check: 'Podezřelé' }, { code: 'de', check: 'Verdächtig' }]) {
    test(`${lang.code}: the AI badge of step 2 on one line at 1440 and 390, the check's label in Why here, no "Ověřit"`, async ({ page }) => {
        await seedSetting(page, 'language', lang.code);
        await page.setViewportSize({ width: 1440, height: 900 });
        await stubGeocoder(page, {});
        await research(page);
        await open(page);
        await expect(modal(page)).toBeVisible();
        const steps = modal(page).locator('.places-steps > li');
        await expect(steps).toHaveCount(3);
        for (const width of [1440, 390]) {
            await page.setViewportSize({ width, height: width < 641 ? 844 : 900 });
            const g = await steps.evaluateAll(lis => lis.map(li => {
                const glyph = li.querySelector('.places-step-g') as HTMLElement;
                const badge = glyph.querySelector('.research-ai-badge') as HTMLElement | null;
                const line = parseFloat(getComputedStyle(li).lineHeight);
                return {
                    textX: Math.round((glyph.nextElementSibling as HTMLElement).getBoundingClientRect().left),
                    oneLine: (badge ?? glyph).getBoundingClientRect().height <= line + 1,
                    fits: glyph.scrollWidth <= glyph.clientWidth + 1,
                };
            }));
            expect(g.map(s => s.oneLine), `one line at ${width}`).toEqual([true, true, true]);
            expect(g.map(s => s.fits), `inside its column at ${width}`).toEqual([true, true, true]);
            expect(new Set(g.map(s => s.textX)).size, `texts aligned at ${width}`).toBe(1);
        }
        await expect(steps.nth(1).locator('.places-step-g .research-ai-badge')).toHaveText(lang.code === 'de' ? 'KI' : 'AI');
        // The app's check of the suspicious Jinov: its label says what the state says.
        await expect(row(page, 'Jinov')).toHaveAttribute('data-state', 'check');
        await row(page, 'Jinov').locator('.place-why-toggle').click();
        await expect(row(page, 'Jinov').locator('.place-why-k').filter({ hasText: lang.check })).toHaveCount(1);
        const shut = modal(page).locator('.place-why-toggle[aria-expanded="false"]:visible');
        for (let n = await shut.count(); n > 0; n = await shut.count()) {
            await shut.first().click();
            await expect(shut).toHaveCount(n - 1);
        }
        await noVerify(page);
        expect(await overflow(page)).toEqual([]);
    });
}

test.describe('nothing found with the research here (1440×900)', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('three ways in the order of the steps: the map differently, the research (AI), a person', async ({ page }) => {
        await stubGeocoder(page, {});
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Horní Lhota');
        await r.locator('.place-find').click();
        const empty = r.locator('.place-empty');
        await expect(empty).toBeVisible({ timeout: 15_000 });
        await expect(empty.locator('.places-steps--empty > li')).toHaveCount(3);
        await expect(empty.locator('.places-steps--empty > li').nth(0).locator('.places-step-g')).toHaveText('⌖');
        await expect(empty.locator('.places-steps--empty > li').nth(1).locator('.places-step-g .research-ai-badge')).toHaveCount(1);
        await expect(empty.locator('.places-steps--empty > li').nth(2).locator('.places-step-g')).toHaveText('✛');
        const look = empty.locator('.place-empty-look');
        expect(await words(look)).toBe('Look up in the research');
        await aiAlone(look);
        await expect(empty.locator('.place-empty-more')).toHaveCount(0);
    });

    test('a redraw of the dialog (the research\'s places changed) does not ask the map again', async ({ page }) => {
        const asked = await stubGeocoder(page, { 'Horní Lhota': [LHOTKA] });
        const b = await research(page);
        await openLive(page, b);
        const r = row(page, 'Horní Lhota');
        await r.locator('.place-find').click();
        await expect(r.locator('.place-result').first()).toBeVisible({ timeout: 15_000 });
        await searchDone(page);
        const n = asked.length;
        expect(n).toBeGreaterThan(0);
        await page.evaluate(() => (window.Strom.UI as unknown as { redrawPlacesKeepingSearch(): void }).redrawPlacesKeepingSearch());
        await expect(row(page, 'Horní Lhota').locator('.place-search')).toBeVisible();
        await page.waitForTimeout(1500);
        expect(asked).toHaveLength(n);
        expect(await page.evaluate(() => (window.Strom.UI as unknown as { placeSearchBusy: boolean }).placeSearchBusy)).toBe(false);
    });
});
