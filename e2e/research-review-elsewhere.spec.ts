import { test, expect, Page } from '@playwright/test';
import {
    agentTaskOf, BRIDGE, fakeAgentTasks, fakeBridge, fakeReview, openResearch, poll, researchGed, REVIEW_FEATURES, reviewItemOf, type FakeBridge, type FakeReview,
} from './research-bridge.js';

/**
 * Tasks to reconsider outside What waits (spec 194 U4 §4): over the Queue "Out of the queue to reconsider: n ·
 * Show ›" (the group unfolded, its band focused), a person's task in the queue with its tag and what changed, its ⋯
 * with Keep / Drop… / Park (no plain Drop; Drop… asks in the group's row), the Table's bubble with its section
 * and "Reconsider ›", and the hypothesis' card "The decision marked n tasks to reconsider ›" opening the group
 * searched by the hypothesis. Invented data (the Pálenští, T04xx, H0012).
 */

const at = '2026-12-17T14:05:00Z';
const change = (ref = 'H0012') => [{ kind: 'hypothesis', ref, at, outcome: 'B', title: 'Otec Jana: Josef, nebo Václav Pálenský?' }];

/** Jan (P0003) with the hypothesis H0012 decided for B by the agent. */
const HYPO = [
    '1 _STROM_HYPO H0012', '2 TITL Otec Jana: Josef, nebo Václav Pálenský?', '2 STAT decided', '2 _PICK Y', '2 _CHOSEN B', '2 _BY agent',
    '2 DECI Zápis 1861 jmenuje Václava.', '2 _AT 2026-12-17',
    '2 _VAR A', '3 TITL Syn Josefa Pálenského', '2 _VAR B', '3 TITL Syn Václava Pálenského',
];
const GED = researchGed(undefined, HYPO);

const items = () => [
    // A person's task in the queue.
    reviewItemOf('T0412', 'Najít křest Jana Pálenského v matrice Lomnice', { human: true, persons: ['P0003'], changes: change() }),
    // Two of the agent's, outside the queue.
    reviewItemOf('T0466', 'Najít sourozence Jana v Lomnici', { persons: ['P0003'], changes: change() }),
    reviewItemOf('T0414', 'Projít sčítání 1880 Lomnice', { taskKind: 'census', changes: [{ kind: 'conflict', ref: 'X0021', at }] }),
];

const ov = (page: Page) => page.locator('#research-overview');
const qrow = (page: Page, id: string) => ov(page).locator(`li.live-queue-row[data-task="${id}"]`);
const menu = (page: Page) => page.locator('#live-task-menu');
const groupHead = (page: Page) => ov(page).locator('.rvw-head button.research-overview__waiting-group');
const search = (page: Page) => ov(page).locator('.research-overview__section-search-input');

async function setup(page: Page, opts: { review?: FakeReview } = {}): Promise<{ bridge: FakeBridge; review: FakeReview }> {
    const review = opts.review ?? fakeReview(items());
    await openResearch(page, { ged: GED });
    const bridge = await fakeBridge(page, {
        features: [...REVIEW_FEATURES, 'waiting.groups', 'task.instruction', 'queue.state'],
        review, treeGed: GED,
        agentTasks: fakeAgentTasks([agentTaskOf('T0412', 'Najít křest Jana Pálenského v matrice Lomnice'), agentTaskOf('T0420', 'Projít sňatky Lomnice 1850–1870')]),
    });
    await poll(page);
    return { bridge, review };
}

const queueToggle = (page: Page) => ov(page).locator('.live-section__head[aria-controls="ov-sec-queue"]');

/** The research overview with its Queue unfolded. */
/** Followed: the Table and the person's card read the marked tasks of the followed research. */
async function followIt(page: Page): Promise<void> {
    await page.goto(`/strom.html?live=${encodeURIComponent(BRIDGE)}`);
    await expect(page.locator('#live-panel')).toBeAttached();
}

async function openOverview(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    if (await queueToggle(page).getAttribute('aria-expanded') === 'false') await queueToggle(page).click();
    await expect(queueToggle(page)).toHaveAttribute('aria-expanded', 'true');
}

test.describe('tasks to reconsider outside What waits', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('the Queue: the row over it, the tag and what changed at a person\'s task; Show opens the group with its band focused', async ({ page }) => {
        await setup(page);
        await openOverview(page);
        const out = ov(page).locator('p.rvw-qout');
        // Three marked, one a person's (in the queue): two outside it.
        await expect(out).toContainText('Out of the queue to reconsider: 2');
        await expect(qrow(page, 'T0412').locator('.rvw-qtag')).toHaveText('to reconsider');
        await expect(qrow(page, 'T0412').locator('.rvw-qwhy')).toHaveText('Hypothesis H0012 decided: B');
        await expect(qrow(page, 'T0420').locator('.rvw-qtag')).toHaveCount(0);
        await out.getByRole('button', { name: 'Show ›' }).click();
        await expect(groupHead(page)).toHaveAttribute('aria-expanded', 'true');
        await expect(groupHead(page)).toBeFocused();
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(3);
    });

    test('the ⋯ of a marked task: Keep through the bridge (the tag goes), Drop… asks in the group\'s row, Park; no plain Drop', async ({ page }) => {
        const { review } = await setup(page);
        await openOverview(page);
        await qrow(page, 'T0412').locator('.live-queue-more').click();
        await expect(menu(page).locator('[role="menuitem"]')).toHaveText(['Keep', 'Drop…', 'Park']);
        await expect(menu(page).locator('[data-action="drop"]')).toHaveCount(0);
        // A task not marked keeps its menu.
        await page.keyboard.press('Escape');
        await qrow(page, 'T0420').locator('.live-queue-more').click();
        await expect(menu(page).locator('[data-action="review-keep"]')).toHaveCount(0);
        await expect(menu(page).locator('[data-action="drop"]')).toHaveCount(1);
        await page.keyboard.press('Escape');
        // Drop…: the group unfolded, the task's row asks.
        await qrow(page, 'T0412').locator('.live-queue-more').click();
        await menu(page).locator('[data-action="review-drop"]').click();
        await expect(groupHead(page)).toHaveAttribute('aria-expanded', 'true');
        await expect(ov(page).locator('li.rvw-item[data-id="T0412"] .rvw-ask')).toBeVisible();
        expect(review.posts).toEqual([]);
        // Keep: written through the bridge, the tag gone from the queue.
        await qrow(page, 'T0412').locator('.live-queue-more').click();
        await menu(page).locator('[data-action="review-keep"]').click();
        await expect.poll(() => review.posts.map(p => [p.do, p.tasks])).toEqual([['keep', ['T0412']]]);
        await expect(qrow(page, 'T0412').locator('.rvw-qtag')).toHaveCount(0);
    });

    test('the Table: the person\'s bubble has the section; Reconsider › opens the group searched by the task', async ({ page }) => {
        await setup(page);
        await followIt(page);
        await page.addStyleTag({ content: '#live-panel { display: none !important; }' });
        await page.locator('#view-mode-table').click();
        await page.locator('#table-container .tv-cols-btn').click();
        const panel = page.getByRole('dialog', { name: 'Columns' });
        const group = panel.locator('.tv-cp-group[data-group="research"]');
        await group.locator('.tv-cp-gtoggle').click();
        await group.getByRole('button', { name: 'All columns: Research' }).click();
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        const jan = await page.evaluate(() => window.Strom.DataManager.getAllPersons().find(p => p.refn === 'P0003')!.id);
        const index = await page.locator('#table-container .tv-headrow [data-col="rSum"]').getAttribute('aria-colindex');
        await page.locator(`#table-container .tv-body .tv-row[data-key="p:${jan}"] [aria-colindex="${index}"]`).click();
        const sec = page.locator('.tv-bubble--research .tv-rbub-sec[data-sec="review"]');
        await expect(sec.locator('.tv-rbub-sec-title')).toHaveText('Tasks to reconsider · 2');
        await expect(sec.locator('.tv-rbub-item-title')).toHaveText([/Najít křest Jana Pálenského/, /Najít sourozence Jana/]);
        await expect(sec.locator('.rvw-qtag')).toHaveCount(2);
        await sec.locator('button[data-rid="reconsider"]').click();
        await expect(ov(page)).toBeVisible();
        await expect(search(page)).toHaveValue('T0412');
        await expect(groupHead(page)).toHaveAttribute('aria-expanded', 'true');
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(1);
    });

    test('the hypothesis\' card: "The decision marked 2 tasks to reconsider ›" opens the group searched by the hypothesis', async ({ page }) => {
        await setup(page);
        await followIt(page);
        const jan = await page.evaluate(() => window.Strom.DataManager.getAllPersons().find(p => p.refn === 'P0003')!.id);
        await page.evaluate((id) => window.Strom.UI.runPersonMenuAction(id, 'research-knows'), jan);
        const card = page.locator('#person-research-modal .person-research-hypo[data-hypo="H0012"]');
        // Decided by the agent in the research: the line under the reason of the folded card.
        await card.locator('.person-research-hypo-head').click();
        const line = card.locator('p.mvc-review button');
        await expect(line).toHaveText('The decision marked 2 tasks to reconsider ›');
        await line.click();
        await expect(page.locator('#person-research-modal')).toBeHidden();
        await expect(ov(page)).toBeVisible();
        await expect(search(page)).toHaveValue('H0012');
        await expect(groupHead(page)).toHaveAttribute('aria-expanded', 'true');
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(2);
    });
});
