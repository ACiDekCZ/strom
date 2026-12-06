import { test, expect, Page, Route } from '@playwright/test';
import { fakeBridge, links, openResearch, poll, pauseClock, BRIDGE, UUID, type FakeBridge } from './research-bridge.js';

/**
 * The mark "Research off · Switch on" (spec 172): where the research changes what a window shows, a research
 * tree whose research does not run says so at the window's heading; on the computer with the research a click
 * switches it on in place (the quiet link `live?tree=…&do=start`, no mark), the window takes in what the research
 * knows without being opened again, and the mark's place stays (no jump). No answer in 30 s: "did not switch on"
 * with Try again and the command. Without a research, while it runs, before its first answer and on a phone
 * without pairing: no switch-on. A fake bridge with invented data: the Fíšek family of Bělokamen čp. 16.
 */

const LIVE = ['live.idle', 'live.stop', 'live.start'];
const LINKS = ['send', 'open', 'live', 'app', 'setup'];
const KEY = 'belokamen|16';

function houseRow(init: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'A0001', key: KEY, place: { key: 'belokamen', id: 'L0001', name: 'Bělokamen' }, house: '16',
        persons: 2, years: { from: 1820, to: 1850 }, state: 'done', at: '2027-03-18T10:00:00Z', task: 'T0040', work: 'house',
        summary: { events: 1, holders: 1, residents: 2, unknown: 0, materials: 0, passed: 1 }, ...init,
    };
}

async function setup(page: Page, opts: { down?: boolean } = {}): Promise<FakeBridge> {
    const bridge = await fakeBridge(page, {
        features: ['house', ...LIVE], links: LINKS, live: { idleMinutes: 0, writes: [] },
        statusExtra: { houses: { on: true, rev: 'r1', counts: { done: 1, running: 0, queued: 0, waiting: 0, held: 0 } } },
    });
    await page.route(u => `${u.origin}${u.pathname}` === `${BRIDGE}/houses`, async (route: Route) => {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ rev: 'r1', houses: [houseRow()] }) });
    });
    await openResearch(page);
    // Josef and his son Jan born in Bělokamen čp. 16.
    await page.evaluate(() => {
        const dm = window.Strom.DataManager;
        for (const p of Object.values(dm.getData().persons) as { id: string; firstName: string }[]) {
            if (p.firstName === 'Josef') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1820' } as never);
            if (p.firstName === 'Jan') dm.updatePerson(p.id as never, { birthPlace: 'Bělokamen', birthAddress: 'čp. 16', birthDate: '1850' } as never);
        }
    });
    await poll(page);
    if (opts.down) {
        bridge.down = true;
        await poll(page);
    }
    return bridge;
}

async function openHouses(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showHousesWindow());
    await expect(page.locator('#houses-modal')).toBeVisible();
}

const badge = (page: Page) => page.locator('#houses-modal .modal-header > .research-live--badge');
const visibleBadges = (page: Page) => page.locator('.research-live--badge:not([hidden]):not(.is-reserved)');

test.describe('Research off: the mark', () => {
    test('Houses: off → "Research off · Switch on", the chip greyed; a click switches on, the states come in place, the window stays', { tag: '@smoke' }, async ({ page }) => {
        const b = await setup(page, { down: true });
        await openHouses(page);
        const mark = badge(page).getByRole('button');
        await expect(mark).toHaveText('Research off·Switch on');
        await expect(mark).toHaveAttribute('title', 'The research shows which houses are researched once it runs.');
        // No terminal, no AI agent: no mark of a research action on it.
        await expect(badge(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // "Researched" stays, greyed, and does nothing.
        const chip = page.locator('#houses-researched');
        await expect(chip).toBeVisible();
        await expect(chip).toHaveAttribute('aria-disabled', 'true');
        await chip.click({ force: true });
        await expect(chip).toHaveAttribute('aria-pressed', 'false');
        await expect(page.locator(`#houses-modal .house-row[data-house="${KEY}"] .hs`)).toHaveCount(0);
        await mark.click();
        expect(await links(page)).toEqual([`strom-research://live?tree=${UUID}&do=start`]);
        await expect(badge(page).locator('.rs-mark--pend')).toHaveText('Switching on…');
        b.down = false;
        await poll(page);
        // Switched on: the mark's place stays (no jump), the house's state comes, the window is still open.
        await expect(badge(page)).toHaveClass(/is-reserved/, { timeout: 15_000 });
        await expect(badge(page)).not.toHaveAttribute('hidden', '');
        await expect(page.locator(`#houses-modal .house-row[data-house="${KEY}"] .hs[data-state="done"]`)).toHaveCount(1);
        await expect(page.locator('#houses-modal')).toBeVisible();
        await expect(chip).not.toHaveAttribute('aria-disabled', 'true');
        await expect(page.locator('#busy-announce')).toHaveText('Research on.');
        // Opened again with the research on: no mark at all.
        await page.evaluate(() => window.Strom.UI.closeDialogById('houses-modal'));
        await openHouses(page);
        await expect(badge(page)).toBeHidden();
        await expect(visibleBadges(page)).toHaveCount(0);
    });

    test('no answer in 30 s: "The research did not switch on · Try again" and the command', async ({ page }) => {
        await page.clock.install({ time: new Date('2027-03-20T09:30:00Z') });
        await setup(page, { down: true });
        await openHouses(page);
        await pauseClock(page);
        await badge(page).getByRole('button').click();
        await page.clock.runFor(150);
        await expect(badge(page).locator('.rs-mark--pend')).toBeVisible();
        await page.clock.runFor(31_000);
        const mark = badge(page).locator('button.rs-mark');
        await expect(mark).toHaveText('The research did not switch on·Try again');
        await expect(mark).toHaveClass(/rs-mark--failed/);
        await expect(badge(page).locator('.research-live-badge-cmd code')).toHaveText('strom live start');
        await mark.click();
        expect(await links(page)).toHaveLength(2);
    });

    test('no mark while the research runs, nor for a copy of a research', async ({ page }) => {
        const b = await setup(page);
        await openHouses(page);
        await expect(visibleBadges(page)).toHaveCount(0);
        await page.evaluate(() => window.Strom.UI.closeDialogById('houses-modal'));
        // A copy of a research (no bridge of its own): never, off or not.
        await page.evaluate(() => {
            const tm = window.Strom.TreeManager;
            tm.patchResearchLink(tm.getActiveTreeId()!, { copy: true });
        });
        b.down = true;
        await poll(page);
        await openHouses(page);
        await expect(page.locator('#houses-modal .research-live--badge:not([hidden])')).toHaveCount(0);
    });

    test('before the first answer of the bridge: no mark (no blink at start)', async ({ page }) => {
        await fakeBridge(page, { features: ['house', ...LIVE], links: LINKS, statusHang: true });
        await openResearch(page);
        await openHouses(page);
        await expect(page.locator('#houses-modal .research-live--badge:not([hidden])')).toHaveCount(0);
    });
});

test.describe('Research off: a phone', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('a phone without pairing: the mark says where the data are, no switch-on, not cut short', async ({ page }) => {
        await setup(page);
        await openHouses(page);
        const mark = badge(page).getByRole('button');
        await expect(mark).toHaveText('Research data are on the computer with the research');
        await expect(mark).toHaveAttribute('aria-expanded', 'false');
        await expect(badge(page).getByText('Switch on')).toHaveCount(0);
        // Its own line under the heading, nothing cut short or wider than the window.
        expect(await mark.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        expect(await page.evaluate(() => document.querySelector('#houses-modal .modal')!.scrollWidth <= window.innerWidth)).toBe(true);
        await mark.click();
        await expect(mark).toHaveAttribute('aria-expanded', 'true');
        await expect(badge(page).locator('.research-live-badge-why')).toHaveText('It can only be switched on at the computer with the research.');
        expect(await links(page)).toEqual([]);
    });
});
