import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';

/**
 * Decisions in the Research overview (1219): no "Waiting on" box in the section Decide; what an item waits on as
 * one muted line under its heading; "whole research" once (in the row, not again in the detail). A place question
 * says whom and when its facts are of ("About 4 people · 1890–1935", one person: the name as a link) from the
 * research's `persons` and `years`; an older research's `on` ("people: 1, 1935") is not shown. Invented data;
 * the bridge is answered by page.route; a fixed clock.
 */

const NOW = new Date('2026-12-19T10:30:00Z');
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const places = { key: 'places', name: 'Places', kind: 'other' };
const web = { key: 'host:commons.example', name: 'commons.example', kind: 'web' };

function waiting(): Record<string, unknown>[] {
    const place = (id: string, extra: Record<string, unknown>) => ({
        id, kind: 'place', section: 'decide', group: places, place: id, question: 'propose', forms: ['Lhotínek'], actions: ['answer'],
        candidates: [{ id: 'c1', name: 'Lhotínek', district: 'Jinov District', country: 'Czechia', lat: 49.631, lon: 15.461 }], ...extra,
    });
    const items: Record<string, unknown>[] = [
        place('L0012', { what: 'Which place is Lhotínek?', on: 'people: 4, 1890–1935', persons: 4, years: [1890, 1935] }),
        place('L0013', { what: 'Which place is H. Lhota?', on: 'people: 1, 1935', persons: 1, years: [1935, 1935], person: 'P0003' }),
        place('L0014', { what: 'Which place is Jinov?', on: 'people: 1, 1935' }),
        { id: 'T0001', what: 'Archive commons.example: the tree holds level 2, its terms say 1', kind: 'check', section: 'decide', group: web,
            on: 'from 1 Dec by the downloader · terms checked 14 Dec', actions: ['answer'] },
    ];
    return items.map((w, i) => ({ order: i, at: new Date(NOW.getTime() - (10 - i) * 3_600_000).toISOString(), ...w }));
}

const ov = (page: Page) => page.locator('#research-overview');
const item = (page: Page, id: string) => ov(page).locator(`#ov-sec-waiting .research-overview__waiting-item[data-id="${id}"]`);

async function open(page: Page, id: string) {
    const it = item(page, id);
    if (!(await it.evaluate(e => e.classList.contains('is-open')))) await it.locator('.research-overview__waiting-row').click();
    await expect(it).toHaveClass(/is-open/);
    return it.locator('.research-overview__waiting-detail');
}

test.describe('Decisions in the Research overview (1219)', () => {
    test.beforeEach(async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page);
        await fakeBridge(page, { accepts: ACCEPTS, waiting: waiting(), features: ['waiting.groups', 'places.answer'], treeGed: researchGed() });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toBeVisible();
        for (const h of await ov(page).locator('#ov-sec-waiting .research-overview__phase-head[aria-expanded="false"]').all()) await h.click();
        for (const g of await ov(page).locator('#ov-sec-waiting .research-overview__waiting-group[aria-expanded="false"]').all()) await g.click();
    });

    test('a place question says whom and when, no box; an archive decision its line; "whole research" once', async ({ page }) => {
        const many = await open(page, 'L0012');
        await expect(many.locator('.research-overview__waiting-on-box')).toHaveCount(0);
        await expect(many.locator('.research-overview__waiting-on-line')).toHaveText('About 4 people · 1890–1935');
        await expect(item(page, 'L0012')).not.toContainText('people: 4');
        await expect(item(page, 'L0012').getByText('whole research')).toHaveCount(1);

        const one = await open(page, 'L0013');
        const line = one.locator('.research-overview__waiting-on-line');
        await expect(line).toHaveText('About the person Jan Fíšek · 1935');
        await expect(line.locator('button.live-person-link')).toHaveText('Jan Fíšek');
    });

    test('an older research without persons: nothing under the heading; another decision: its on as a line', async ({ page }) => {
        const old = await open(page, 'L0014');
        await expect(old.locator('.research-overview__waiting-on-line, .research-overview__waiting-on-box')).toHaveCount(0);
        await expect(item(page, 'L0014')).not.toContainText('people: 1');
        await expect(item(page, 'L0014').getByText('whole research')).toHaveCount(1);

        const arch = await open(page, 'T0001');
        await expect(arch.locator('.research-overview__waiting-on-box')).toHaveCount(0);
        await expect(arch.locator('.research-overview__waiting-on-line')).toHaveText('from 1 Dec by the downloader · terms checked 14 Dec');
        await expect(item(page, 'T0001').getByText('whole research')).toHaveCount(1);
    });
});
