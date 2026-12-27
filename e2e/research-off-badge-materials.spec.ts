import { test, expect, Page, Locator, Route } from '@playwright/test';
import {
    fakeBridge, fakeMaterial, fakeSurnames, links, materialFile, openResearch, poll, researchGed,
    MATERIAL_FEATURES, BRIDGE, UUID, type FakeBridge, type FakeMaterial,
} from './research-bridge.js';

/**
 * The mark "Research off · Switch on" in Materials and Surname spellings (spec 172 §9): the Materials window
 * says it after its counts (always, also with a remembered list), its strip only the time and what can be
 * edited now, no start link of its own; a click switches the research on in place (`live?…&do=start`, no mark)
 * and the window reads the fresh list without being opened again. The suggestions of Surname spellings carry
 * the mark after their heading, "Suggest from the research" greyed until the research runs. The Sources window
 * with images only in the research: the mark after its title, "Load all from the research…" greyed until then.
 * Invented data.
 */

const DESKTOP = { width: 1440, height: 900 };
const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const START = `strom-research://live?tree=${UUID}&do=start`;
const MEDIA_ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true,
    media: { max: 500 * 1024 * 1024, region: true, tasks: 'open', batch: { files: 5000, bytes: 20 * 1024 * 1024 * 1024, zip: true } } };
const PEOPLE = { P0001: 'Josef Fíšek', P0002: 'Anna Svobodová', P0003: 'Jan Fíšek' };

const markOf = (scope: Locator): Locator => scope.locator('.research-live--badge').first();

test.describe('Research off: Materials', () => {
    test.use({ viewport: DESKTOP });

    async function setup(page: Page): Promise<{ bridge: FakeBridge; material: FakeMaterial }> {
        const material = fakeMaterial({
            files: [materialFile(1, { persons: ['P0003'] }), materialFile(2, { persons: [] })],
            batches: [], people: PEOPLE,
        });
        const bridge = await fakeBridge(page, {
            accepts: MEDIA_ACCEPTS, features: [...MATERIAL_FEATURES, ...LIVE], links: LINKS,
            live: { idleMinutes: 0, writes: [] }, material, treeGed: researchGed(),
        });
        await openResearch(page, { media: true });
        await page.evaluate(({ uuid, base, accepts }) => {
            localStorage.setItem(`strom-research-bridge:${uuid}`, JSON.stringify({ base, accepts }));
        }, { uuid: UUID, base: BRIDGE, accepts: MEDIA_ACCEPTS });
        await poll(page);
        return { bridge, material };
    }

    const win = (page: Page) => page.locator('#materials-modal');

    async function openWindow(page: Page): Promise<void> {
        await page.evaluate(() => (window.Strom.UI as unknown as { openMaterials(o: unknown): void }).openMaterials({}));
        await expect(win(page)).toBeVisible();
    }

    test('off: the mark after the counts, "Status as of", no start link; a click switches on and the fresh list comes in place', async ({ page }) => {
        const { bridge, material } = await setup(page);
        // The whole list came with the first poll: remembered.
        await expect.poll(() => material.asks.includes('')).toBe(true);
        bridge.down = true;
        await poll(page);
        await openWindow(page);
        await expect(win(page)).toHaveAttribute('data-state', 'stale');
        const mark = markOf(win(page).locator('.mw-titles'));
        const btn = mark.getByRole('button');
        await expect(btn).toHaveText('Research off·Switch on');
        await expect(btn).toHaveAttribute('title', 'A fresh list from the research and its edits are possible once the research runs.');
        // Right after the counts, no mark of a research action on it (no terminal, no AI agent).
        await expect(win(page).locator('.mw-summary + .research-live--badge')).toHaveCount(1);
        await expect(mark.locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The strip: the time and what can be edited, nothing of the research's state, no start link.
        const status = win(page).locator('.mw-status');
        await expect(status).toContainText('Status as of');
        await expect(status).toContainText('Titles and links of files in the tree can be edited and are written with the tree.');
        await expect(status).not.toContainText('not running');
        await expect(win(page).locator('.materials-start, [data-mw="start"]')).toHaveCount(0);
        await expect(win(page).locator('.mw-summary')).toContainText('2 materials');

        // Meanwhile the research got a third file: switched on, the window reads it without being opened again.
        material.files.push(materialFile(3, { persons: ['P0001'] }));
        await btn.click();
        expect(await links(page)).toEqual([START]);
        await expect(mark.locator('.rs-mark--pend')).toBeVisible();
        bridge.down = false;
        await poll(page);
        await expect(mark).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(status).toBeHidden();
        await expect(win(page).locator('.mw-summary')).toContainText('3 materials');
        await expect(win(page)).toBeVisible();
        // Opened again with the research on: no mark.
        await page.evaluate(() => (window.Strom.UI as unknown as { closeMaterials(): void }).closeMaterials());
        await openWindow(page);
        await expect(win(page).locator('.research-live--badge:not([hidden]):not(.is-reserved)')).toHaveCount(0);
    });
});

test.describe('Research off: Surname spellings', () => {
    function ged(): string {
        const indi = (ref: string, name: string, birth: string): string[] => [
            `0 @${ref}@ INDI`, `1 NAME ${name}`, '1 SEX M', '1 BIRT', `2 DATE ${birth}`, `1 REFN ${ref}`, '2 TYPE strom-research',
        ];
        return [
            '0 HEAD', '1 SOUR STROM_RESEARCH', '2 NAME Strom Research', '1 DATE 27 SEP 2026',
            `1 _STROM_TREE ${UUID}`, '1 _STROM_LINKS send open live app setup', '1 CHAR UTF-8', '1 NOTE Talvanen',
            ...indi('P0001', 'Jan /Talvanen/', '1820'),
            ...indi('P0002', 'Eero /Talvainen/', '1850'),
            '0 TRLR',
        ].join('\n');
    }
    const SUGGESTION = {
        id: 'talvainen|talvanen', forms: ['Talvanen', 'Talvainen'], level: 'documented', rule: 'same-person', persons: 2, places: ['Kallio'],
        evidence: [{ person: 'P0002', name: 'Eero Talvanen', form: 'Talvainen', citation: 'Birth register Kallio 1850, p. 3' }],
    };

    test('off: the mark after the heading, "Suggest from the research" greyed; switched on, it comes alive in place', async ({ page }) => {
        const bridge = await fakeBridge(page, {
            features: ['surnames.suggest', 'surnames.read', ...LIVE], links: LINKS, live: { idleMinutes: 0, writes: [] },
            surnames: fakeSurnames({ suggestions: [SUGGESTION] }), treeGed: ged(),
        });
        await openResearch(page, { ged: ged() });
        await poll(page);
        bridge.down = true;
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showSurnamesDialog());
        const section = page.locator('#surnames-suggest');
        await expect(section).toBeVisible();
        const mark = markOf(section.locator('.ss-head'));
        const btn = mark.getByRole('button');
        await expect(btn).toHaveText('Research off·Switch on');
        await expect(btn).toHaveAttribute('title', 'Suggestions from the research come once it runs; only the saved ones show now.');
        await expect(section.locator('.ss-title + .research-live--badge')).toHaveCount(1);
        const suggest = section.getByRole('button', { name: 'Suggest from the research', exact: true });
        await expect(suggest).toBeDisabled();
        await expect(section).not.toContainText('available while the research is running');
        expect(bridge.surnames!.asks).toBe(0);

        await btn.click();
        expect(await links(page)).toEqual([START]);
        bridge.down = false;
        await poll(page);
        await expect(suggest).toBeEnabled({ timeout: 15_000 });
        await expect(page.locator('#surnames-modal')).toBeVisible();
        await suggest.click();
        await expect(section.locator('.ss-card')).toHaveCount(1);
    });
});

test.describe('Research off: images from the research', () => {
    /** The research's file: S0001 with two crops left out for its settings, S0002 with one. */
    function heldGed(): string {
        return researchGed().replace('1 _STROM_READ research', [
            '1 _STROM_READ research', '1 _STROM_IMG_OMITTED scope', '2 _STROM_CLIP C0001', '2 _STROM_CLIP C0002',
            '0 @S0002@ SOUR', '1 TITL Křestní matrika Kolín', '1 REFN S0002', '1 _STROM_IMG_OMITTED limit', '2 _STROM_CLIP C0003',
        ].join('\n'));
    }

    test('off: the mark after the Sources title, "Load all from the research…" greyed; switched on, it opens the warning', async ({ page }) => {
        await page.setViewportSize(DESKTOP);
        const bridge = await fakeBridge(page, { features: ['excerpt.get', ...LIVE], links: LINKS, live: { idleMinutes: 0, writes: [] }, treeGed: heldGed() });
        const cors = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
        await page.route(url => url.href.startsWith(`${BRIDGE}/excerpts`), async (route: Route) => {
            if (bridge.down) return route.abort('connectionrefused');
            return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({
                head: bridge.head, level: 'app', count: 2, clips: 3, bytes: 3 * 300 * 1024, estimated: false,
                sources: [
                    { source: 'S0001', why: 'scope', clips: ['C0001', 'C0002'], bytes: 2 * 300 * 1024, ready: true },
                    { source: 'S0002', why: 'limit', clips: ['C0003'], bytes: 300 * 1024, ready: false },
                ],
            }) });
        });
        await openResearch(page, { ged: heldGed() });
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { autoLoadImages: false });
        });
        await poll(page);
        bridge.down = true;
        await poll(page);
        await page.evaluate(() => window.Strom.UI.showSourcesDialog());
        const modal = page.locator('#sources-modal');
        const mark = modal.locator('.modal-header > h2 + .research-live--badge');
        await expect(mark.getByRole('button')).toHaveText('Research off·Switch on');
        await expect(mark.getByRole('button')).toHaveAttribute('title', 'Missing images load once the research runs.');
        await modal.locator('#sources-filter [data-filter="imageHeld"]').click();
        const open = modal.locator('#sources-bulk-open');
        await expect(open).toBeDisabled();
        await expect(modal.locator('#sources-bulk')).not.toContainText('not running');

        await mark.getByRole('button').click();
        expect(await links(page)).toEqual([START]);
        bridge.down = false;
        await poll(page);
        await expect(mark).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(open).toBeEnabled();
        await open.click();
        await expect(modal.locator('#sources-bulk-go')).toBeVisible();
    });
});
