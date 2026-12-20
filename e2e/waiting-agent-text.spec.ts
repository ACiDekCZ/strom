import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';
import { followManaged } from './live-directions-bridge';

/**
 * "For an agent: all · by the filter (N)" on the right of Awaiting action's heading (1219, 1220): a click opens a
 * new tab with the list as plain text (Markdown), made at that moment, in the order of the app — all of them, or
 * only what the filter or search shows (only while one narrows the section, and not when it shows nothing). Seen
 * with the section folded too. The same from the overview's own window. Not on a phone (390). German at 1440 and
 * 1024 in light and dark: the heading's row stays one line, nothing spills. Invented data; the bridge answered by
 * page.route.
 */

const NOW = new Date('2026-12-19T10:30:00Z');
const ACCEPTS = { mode: 'research', sync: { auto: 'write' }, sources: true, verified: true, media: null };
const archive = { key: 'repo:R0001', name: 'Archiv Čapkov', kind: 'archive', url: 'https://archiv.example/capkov' };
const office = { key: 'to:Fara Velký Dvůr', name: 'Fara Velký Dvůr', kind: 'office' };
const web = { key: 'host:rodokmen.example', name: 'rodokmen.example', kind: 'web' };

/** Twelve to do, in three places, in the research's order; two sent. */
function waiting(): Record<string, unknown>[] {
    const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
    const items: Record<string, unknown>[] = [];
    for (let i = 1; i <= 4; i++) items.push({ id: `T000${i}`, what: `Uložit snímky matriky Čapkov ${1840 + i}`, kind: 'images', section: 'images', group: archive,
        inbox: { have: 0, want: 2, missing: [10 * i, 10 * i + 1], dir: `/Výzkum/inbox/T000${i}` }, actions: ['folder'] });
    for (let i = 5; i <= 8; i++) items.push({ id: `T000${i}`, what: `Napsat faře o zápis ${i}`, kind: 'letter', section: 'letter', group: office, to: 'Fara Velký Dvůr', actions: ['answer'] });
    for (let i = 9; i <= 12; i++) items.push({ id: `T00${String(i).padStart(2, '0')}`, what: `Dohledat sňatek ${i} na rodokmen.example`, kind: 'web', section: 'web', group: web, actions: ['answer'] });
    items.push({ id: 'T0013', what: 'Odeslaný dopis faře', kind: 'letter', section: 'letter', group: office, phase: 'sent', sentDay: '2026-12-10', actions: ['answer'] });
    items.push({ id: 'T0014', what: 'Odeslaný dopis faře 2', kind: 'letter', section: 'letter', group: office, phase: 'sent', sentDay: '2026-12-11', actions: ['answer'] });
    return items.map((w, i) => ({ order: i, at: at(100 - i), ...w }));
}

const ov = (page: Page) => page.locator('#research-overview');
const heading = (page: Page) => ov(page).locator('[aria-controls="ov-sec-waiting"]');
const headRow = (page: Page) => ov(page).locator('.live-section__headrow--agent');
const links = (page: Page) => headRow(page).locator('.research-overview__agent-tasks');
const link = (page: Page, key: 'all' | 'filter') => links(page).locator(`[data-agent-tasks="${key}"]`);
const field = (page: Page) => ov(page).locator('#ov-sec-waiting .research-overview__section-search-input');
const chip = (page: Page, f: string) => ov(page).locator(`#ov-sec-waiting .research-overview__waiting-filters [data-filter="${f}"]`);

/** The tab a link opens and its text. */
async function followed(page: Page, key: 'all' | 'filter'): Promise<string> {
    const [tab] = await Promise.all([page.context().waitForEvent('page'), link(page, key).click()]);
    await tab.waitForLoadState('domcontentloaded');
    expect(tab.url()).toMatch(/^blob:/);
    const text = await tab.locator('body').innerText();
    await tab.close();
    return text;
}

/** Ids as the text lists them. */
const listed = (text: string): string[] => [...text.matchAll(/^### \d+\. (\S+) · /gm)].map(m => m[1]);

async function researchTree(page: Page, width = 1440): Promise<void> {
    await page.clock.setFixedTime(NOW);
    await page.setViewportSize({ width, height: 900 });
    await openResearch(page);
    await fakeBridge(page, { accepts: ACCEPTS, waiting: waiting(), features: ['waiting.groups'], treeGed: researchGed() });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
}

/** Elements of `loc` whose content is wider than they are (none may spill). */
const spill = (page: Page) => headRow(page).evaluate((o) => [o, ...o.querySelectorAll('*')]
    .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip'].includes(getComputedStyle(n).overflowX))
    .map(n => `${(n as HTMLElement).className} ${n.scrollWidth}/${n.clientWidth}`));

test.describe('Tasks for an agent (1219, 1220)', () => {
    test('in the heading, on the right: "all" alone without a filter, seen folded too; it opens every item in the app order', async ({ page }) => {
        await researchTree(page);
        await expect(links(page)).toBeVisible();
        await expect(links(page)).toHaveText('For an agent: all');
        await expect(link(page, 'filter')).toHaveCount(0);
        // Not inside the heading's button (a link in a button is no link), on its right.
        await expect(heading(page).locator('.research-overview__agent-tasks')).toHaveCount(0);
        const [hb, lb, ab, sb] = await Promise.all([heading(page).locator('.live-section__title').boundingBox(), links(page).boundingBox(),
            link(page, 'all').boundingBox(), ov(page).locator('#ov-sec-waiting').boundingBox()]);
        expect(ab!.x).toBeGreaterThan(hb!.x + hb!.width);
        expect(Math.abs((ab!.x + ab!.width) - (sb!.x + sb!.width))).toBeLessThan(4);
        expect(lb!.height).toBeLessThan(24);
        // No mark: it stays in the app (no terminal, no agent started).
        await expect(links(page).locator('.research-open-mark, .ai-badge')).toHaveCount(0);

        const all = await followed(page, 'all');
        expect(all).toContain('# Tasks for an agent');
        expect(all).toContain('Listed: all, in the order of Awaiting action in the app.');
        expect(listed(all)).toEqual(['T0001', 'T0002', 'T0003', 'T0004', 'T0005', 'T0006', 'T0007', 'T0008', 'T0009', 'T0010', 'T0011', 'T0012', 'T0013', 'T0014']);
        expect(all).toContain('- Folder: /Výzkum/inbox/T0001');
        expect(all).toContain('strom task sent T0005');
        expect(all).toContain('## Awaiting a reply · 2');
        expect(all).toContain('- Sent: 2026-12-10');
        // The page is plain text: nothing of the app in it.
        expect(all).not.toContain('<');

        // Folded: the links stay in the heading.
        await heading(page).click();
        await expect(heading(page)).toHaveAttribute('aria-expanded', 'false');
        await expect(link(page, 'all')).toBeVisible();
        expect(listed(await followed(page, 'all'))).toHaveLength(14);
    });

    test('a filter or a search: "by the filter (N)" lists only what it shows, in its order; nothing shown, no such link', async ({ page }) => {
        await researchTree(page);
        // The letters: four to do and two sent.
        await chip(page, 'letter').click();
        await expect(link(page, 'filter')).toHaveText('by the filter (6)');
        await expect(links(page)).toHaveText('For an agent: all · by the filter (6)');
        const letters = await followed(page, 'filter');
        expect(listed(letters)).toEqual(['T0005', 'T0006', 'T0007', 'T0008', 'T0013', 'T0014']);
        expect(letters).toContain('Listed: the 6 of 14 the filter of Awaiting action shows in the app, in its order.');
        // "all" stays all.
        expect(listed(await followed(page, 'all'))).toHaveLength(14);

        // A search within it: what it finds.
        await field(page).fill('zápis 7');
        await expect(link(page, 'filter')).toHaveText('by the filter (1)');
        expect(listed(await followed(page, 'filter'))).toEqual(['T0007']);
        // Nothing found: only "all".
        await field(page).fill('nic takového');
        await expect(link(page, 'filter')).toHaveCount(0);
        await expect(link(page, 'all')).toBeVisible();
        // The search alone, without the chip.
        await field(page).fill('sňatek');
        await chip(page, 'all').click();
        await expect(link(page, 'filter')).toHaveText('by the filter (4)');
        expect(listed(await followed(page, 'filter'))).toEqual(['T0009', 'T0010', 'T0011', 'T0012']);
        // Cleared: "all" alone again.
        await field(page).fill('');
        await expect(link(page, 'filter')).toHaveCount(0);
    });

    test('made at the click: an item gone from the research is gone from the next text', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page);
        const b = await fakeBridge(page, { accepts: ACCEPTS, waiting: waiting(), features: ['waiting.groups'], treeGed: researchGed() });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        expect(listed(await followed(page, 'all'))[0]).toBe('T0001');
        b.waiting = (b.waiting ?? []).filter(w => (w as { id: string }).id !== 'T0001');
        await poll(page);
        const next = await followed(page, 'all');
        expect(listed(next)[0]).toBe('T0002');
        expect(listed(next)).not.toContain('T0001');
    });

    test('German at 1440 and 1024, light and dark: the links on one short line of their own under the title, on the right; the title not cut, nothing spills; a phone (390) offers no links', async ({ page }) => {
        await researchTree(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await chip(page, 'letter').click();
        for (const width of [1440, 1024]) {
            await page.setViewportSize({ width, height: 900 });
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            await expect(links(page)).toHaveText('Für einen Agenten: alle · nach Filter (6)');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                // The overview may draw itself again meanwhile (a poll, the scheme): measured on the row as it is.
                await expect(async () => {
                    await headRow(page).evaluate(n => n.scrollIntoView({ block: 'center' }));
                    expect(await spill(page)).toEqual([]);
                    const [box, title, sec, help] = await Promise.all([links(page).boundingBox(), heading(page).locator('.live-section__title').boundingBox(),
                        ov(page).locator('#ov-sec-waiting').boundingBox(), headRow(page).locator('.help-mark').boundingBox()]);
                    // The panel has no room beside the title: one short line under it, on the right, inside the section.
                    expect(box!.height).toBeLessThan(24);
                    expect(box!.y).toBeGreaterThanOrEqual(title!.y + title!.height - 1);
                    expect(box!.y).toBeLessThan(title!.y + title!.height + 12);
                    expect(Math.abs((box!.x + box!.width) - (sec!.x + sec!.width))).toBeLessThan(4);
                    // "?" stays on the title's line.
                    expect(Math.abs((help!.y + help!.height / 2) - (title!.y + title!.height / 2))).toBeLessThan(8);
                    // The title is not cut short for them.
                    expect(await heading(page).locator('.live-section__title').evaluate(n => n.scrollWidth <= n.clientWidth)).toBe(true);
                }).toPass({ timeout: 5000 });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            }
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        const de = await followed(page, 'all');
        expect(de).toContain('# Aufgaben für einen Agenten');
        expect(de).toContain('## Zu erledigen · 12');

        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page).locator('#ov-sec-waiting')).toBeAttached();
        await expect(links(page)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });

    test('from the overview’s own window: its link opens the text too', async ({ page }) => {
        await followManaged(page, { features: ['waiting.groups'], waiting: waiting() });
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await popup.setViewportSize({ width: 760, height: 800 });
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        await expect(link(popup, 'all')).toBeVisible();
        // Wide: on the heading's line, right of the title.
        const pl = popup.locator('.live-section__headrow--agent .research-overview__agent-tasks');
        await popup.screenshot({ path: test.info().outputPath('own-window.png') });
        const [title, box] = await Promise.all([popup.locator('[aria-controls="ov-sec-waiting"] .live-section__title').boundingBox(), pl.boundingBox()]);
        expect(Math.abs((box!.y + box!.height / 2) - (title!.y + title!.height / 2))).toBeLessThan(8);
        expect(box!.x).toBeGreaterThan(title!.x + title!.width);
        const text = await followed(popup, 'all');
        expect(listed(text)[0]).toBe('T0001');
        expect(listed(text)).toContain('T0011');
    });
});
