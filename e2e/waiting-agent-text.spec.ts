import { test, expect, Page } from '@playwright/test';
import { fakeBridge, openResearch, poll, researchGed } from './research-bridge.js';
import { followManaged } from './live-directions-bridge';

/**
 * "Tasks for an agent (all)" and "(first 10)" at the end of Awaiting action (1219): a click opens a new tab with
 * the list as plain text (Markdown), made at that moment, in the order of the app — the first ten to do, not the
 * eleventh; all of them with what awaits a reply. The same from the overview's own window. Not on a phone (390).
 * German at 1440 in light and dark: nothing spills. Invented data; the bridge answered by page.route.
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
const links = (page: Page) => ov(page).locator('#ov-sec-waiting .research-overview__agent-tasks');
const link = (page: Page, key: 'all' | 'first') => links(page).locator(`[data-agent-tasks="${key}"]`);

/** The tab a link opens and its text. */
async function followed(page: Page, key: 'all' | 'first'): Promise<string> {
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
const spill = (page: Page) => links(page).evaluate((o) => [o, ...o.querySelectorAll('*')]
    .filter(n => n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0 && !['hidden', 'clip'].includes(getComputedStyle(n).overflowX))
    .map(n => `${(n as HTMLElement).className} ${n.scrollWidth}/${n.clientWidth}`));

test.describe('Tasks for an agent (1219)', () => {
    test('first 10 opens a readable page with the first ten to do in the app order, not the eleventh; all adds the rest and the sent', async ({ page }) => {
        await researchTree(page);
        await expect(links(page)).toBeVisible();
        await expect(link(page, 'all')).toHaveText('Tasks for an agent (all)');
        await expect(link(page, 'first')).toHaveText('Tasks for an agent (first 10)');
        // No mark: it stays in the app (no terminal, no agent started).
        await expect(links(page).locator('.research-open-mark, .ai-badge')).toHaveCount(0);

        const first = await followed(page, 'first');
        expect(first).toContain('# Tasks for an agent');
        expect(first).toContain('Listed: the first 10 of 12 to do');
        expect(listed(first)).toEqual(['T0001', 'T0002', 'T0003', 'T0004', 'T0005', 'T0006', 'T0007', 'T0008', 'T0009', 'T0010']);
        expect(first).not.toContain('T0011');
        expect(first).toContain('- Folder: /Výzkum/inbox/T0001');
        expect(first).toContain('strom task sent T0005');

        const all = await followed(page, 'all');
        expect(listed(all)).toEqual(['T0001', 'T0002', 'T0003', 'T0004', 'T0005', 'T0006', 'T0007', 'T0008', 'T0009', 'T0010', 'T0011', 'T0012', 'T0013', 'T0014']);
        expect(all).toContain('## Awaiting a reply · 2');
        expect(all).toContain('- Sent: 2026-12-10');
        // The page is plain text: nothing of the app in it.
        expect(all).not.toContain('<');
    });

    test('made at the click: an item gone from the research is gone from the next text', async ({ page }) => {
        await page.clock.setFixedTime(NOW);
        await page.setViewportSize({ width: 1440, height: 900 });
        await openResearch(page);
        const b = await fakeBridge(page, { accepts: ACCEPTS, waiting: waiting(), features: ['waiting.groups'], treeGed: researchGed() });
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        expect(listed(await followed(page, 'first'))[0]).toBe('T0001');
        b.waiting = (b.waiting ?? []).filter(w => (w as { id: string }).id !== 'T0001');
        await poll(page);
        const next = await followed(page, 'first');
        expect(listed(next)[0]).toBe('T0002');
        expect(listed(next)).toContain('T0011');
    });

    test('German at 1440 and 1024, light and dark: nothing spills; a phone (390) offers no links', async ({ page }) => {
        await researchTree(page);
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        for (const width of [1440, 1024]) {
            await page.setViewportSize({ width, height: 900 });
            await page.evaluate(() => window.Strom.UI.openResearchOverview());
            await expect(link(page, 'first')).toHaveText('Aufgaben für einen Agenten (erste 10)');
            for (const scheme of ['light', 'dark'] as const) {
                await page.emulateMedia({ colorScheme: scheme });
                // The overview may draw itself again meanwhile (a poll, the scheme): measured on the row as it is.
                await expect(async () => {
                    await links(page).evaluate(n => n.scrollIntoView({ block: 'center' }));
                    expect(await spill(page)).toEqual([]);
                    const [box, sec] = await Promise.all([links(page).boundingBox(), ov(page).locator('#ov-sec-waiting').boundingBox()]);
                    expect(box!.x + box!.width).toBeLessThanOrEqual(sec!.x + sec!.width + 1);
                }).toPass({ timeout: 5000 });
                expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
            }
        }
        await page.setViewportSize({ width: 1440, height: 900 });
        const de = await followed(page, 'first');
        expect(de).toContain('# Aufgaben für einen Agenten');
        expect(de).toContain('## Zu erledigen · 10');

        await page.setViewportSize({ width: 390, height: 844 });
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page).locator('#ov-sec-waiting')).toBeVisible();
        await expect(links(page)).toHaveCount(0);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    });

    test('from the overview’s own window: its link opens the text too', async ({ page }) => {
        await followManaged(page, { features: ['waiting.groups'], waiting: waiting() });
        await page.locator('#view-window-btn').click();
        const [popup] = await Promise.all([page.waitForEvent('popup'), page.locator('#view-window-menu [data-view="overview"]').click()]);
        await popup.waitForLoadState('domcontentloaded');
        await expect(popup.locator('#research-overview.research-overview--window')).toBeVisible();
        const head = popup.locator('#research-overview .live-section__head[aria-controls="ov-sec-waiting"]');
        if (await head.getAttribute('aria-expanded') === 'false') await head.click();
        await expect(link(popup, 'first')).toBeVisible();
        const text = await followed(popup, 'first');
        expect(listed(text)[0]).toBe('T0001');
        expect(text).not.toContain('T0011');
    });
});
