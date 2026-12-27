import { readFileSync } from 'node:fs';
import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed, type FakeBridge } from './research-bridge.js';

/**
 * An archive whose images come by hand only (spec 206 K2.5): nowhere is the browser nor "Retry with the agent"
 * offered for it, whatever an older bridge still says in `/status.browser` and `waiting`; the archives that allow
 * another way keep both, and a research without `archives.app` is as before. An archive that refused access says so,
 * without a button. A fake bridge, the samples of `src/__tests__/fixtures/research-archives.json`, a fixed clock.
 */

const NOW = new Date('2026-12-27T10:30:00Z');
const FEATURES = ['status.parts', 'waiting.groups', 'waiting.answer', 'waiting.retry', 'browser.state', 'archives.app'];
const HAND = 'Ruční archiv Dvorce';
const FREE = 'Volný archiv Lhotka';
const samples = (): { status: Record<string, unknown>; list: { rev: string; items: Record<string, unknown>[] } & Record<string, unknown> } =>
    JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/research-archives.json', import.meta.url), 'utf8'));

const task = (id: string, host: string, name: string, retry: Record<string, unknown>, order: number): Record<string, unknown> => ({
    id, what: `Matrika ${id}`, kind: 'images', section: 'images', at: '2026-12-27T08:00:00Z', order, person: 'P0001', url: `https://${host}/kniha`,
    group: { key: `repo:${name}`, kind: 'archive', url: `https://${host}`, name }, actions: ['images', 'answer', 'chat'], retry,
});

async function setup(page: Page, o: { features?: string[]; width?: number; device?: boolean } = {}): Promise<FakeBridge> {
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width: o.width ?? 1440, height: 900 });
    await openResearch(page);
    const { status, list } = samples();
    const hand = list.items.find(i => i.key === 'dfg-viewer')!;
    hand.hosts = ['www.dvorce.example'];
    const b = await fakeBridge(page, {
        features: o.features ?? FEATURES, links: ['send', 'open', 'live', 'app', 'setup', 'chat', 'task', 'archive'], treeGed: researchGed(),
        accepts: { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: { taskImages: true } },
        archives: { status, list, reads: 0 },
        waiting: [
            task('T0051', 'dvorce.example', HAND, { why: 'held', host: 'www.dvorce.example', images: 2, can: true }, 0),
            task('T0052', 'dvorce.example', HAND, { why: 'no-extension', can: true }, 1),
            task('T0053', 'dvorce.example', HAND, { why: 'archive-refused', can: false, host: 'dvorce.example', says: '403', until: '2026-12-28T10:00:00Z' }, 2),
            task('T0061', 'snimky.lhotka.example', FREE, { why: 'held', host: 'snimky.lhotka.example', images: 2, can: true }, 3),
            task('T0062', 'snimky.lhotka.example', FREE, { why: 'held', host: 'snimky.lhotka.example', images: 1, can: true }, 4),
        ],
        statusExtra: {
            agent: { id: 'claude', name: 'Claude Code' },
            browser: { state: 'ready', archives: [
                { host: 'dvorce.example', title: HAND, permitted: false }, { host: 'snimky.lhotka.example', title: FREE, permitted: false },
            ] },
        },
    });
    await poll(page);
    return b;
}

const overview = (page: Page) => page.locator('#research-overview');
async function openTask(page: Page, id: string) {
    const folded = overview(page).locator('.research-overview__waiting-group[aria-expanded="false"]');
    while (await folded.count() > 0) await folded.first().click();
    const it = overview(page).locator(`.research-overview__waiting-item[data-id="${id}"]`);
    await it.locator('.research-overview__waiting-row').click();
    await expect(it.locator('.research-overview__waiting-detail')).toBeVisible();
    return it;
}
const RETRY = /Retry( all)? with the agent/;

test('by hand only: neither the browser nor a retry anywhere; the others keep both', async ({ page }) => {
    const b = await setup(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect.poll(() => b.archives!.reads).toBe(1);
    await expect(overview(page)).toBeVisible();
    const band = (name: string) => overview(page).locator('.research-overview__waiting-grouphead').filter({ hasText: name });
    await expect(band(FREE).getByRole('button', { name: RETRY })).toHaveCount(1);
    await expect(band(HAND).getByRole('button', { name: RETRY })).toHaveCount(0);
    await expect(band(HAND)).not.toContainText(/browser|Chrome|tomorrow/i);
    for (const id of ['T0051', 'T0052', 'T0053']) {
        const it = await openTask(page, id);
        await expect(it.getByRole('button', { name: RETRY }), id).toHaveCount(0);
        await expect(it, id).not.toContainText(/browser|Chrome|extension|tomorrow/i);
    }
    await expect(overview(page).locator('.research-overview__waiting-item[data-id="T0053"]')).toContainText('The archive refused access; a person saves the images.');
    const free = await openTask(page, 'T0061');
    await expect(free.getByRole('button', { name: RETRY })).toHaveCount(1);
    await page.keyboard.press('Escape');

    // The agent's browser in "Research for this tree".
    await page.evaluate(() => { window.Strom.UI.closeResearchOverview?.(); window.Strom.UI.researchActionTreeSettings(); });
    const dl = page.locator('#research-tree-settings-modal dl[data-browser-research]');
    await expect(dl).toContainText(FREE);
    await expect(dl).not.toContainText(HAND);
    // Read once for one `rev`, never written.
    await poll(page);
    expect(b.archives!.reads).toBe(1);
    expect(b.archives!.posts ?? []).toEqual([]);
});

test('an older research without archives.app: as before', async ({ page }) => {
    const b = await setup(page, { features: FEATURES.filter(f => f !== 'archives.app') });
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    const it = await openTask(page, 'T0051');
    await expect(it.getByRole('button', { name: RETRY })).toHaveCount(1);
    await page.evaluate(() => { window.Strom.UI.closeResearchOverview?.(); window.Strom.UI.researchActionTreeSettings(); });
    await expect(page.locator('#research-tree-settings-modal dl[data-browser-research]')).toContainText(HAND);
    expect(b.archives!.reads).toBe(0);
});

test('on a phone', async ({ page }) => {
    const b = await setup(page, { width: 390 });
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect.poll(() => b.archives!.reads).toBe(1);
    for (const id of ['T0051', 'T0053']) {
        const it = await openTask(page, id);
        await expect(it.getByRole('button', { name: RETRY }), id).toHaveCount(0);
        await expect(it, id).not.toContainText(/browser|Chrome|extension/i);
    }
});
