import { test, expect, Page } from '@playwright/test';
import {
    bumpReview, fakeBridge, fakeReview, openResearch, poll, researchGed, REVIEW_AGENT_FEATURES, REVIEW_FEATURES, reviewItemOf, reviewProposalOf, reviewRefusal,
    type FakeBridge, type FakeReview,
} from './research-bridge.js';

/**
 * Tasks to reconsider in What waits (spec 194 U4 §1, §2, §7): their own group under Decide after Hypotheses, its
 * band's counts and changes, each task's row with the agent's proposal, Keep / Drop through the bridge with Undo in
 * the toast, a person's task asking in its row, a list changed meanwhile read again, the group gone with its last
 * task, nothing new without `task.review`. Invented data (the Pálenští, T04xx, H0012).
 */

const at = '2026-12-17T14:05:00Z';
const hypotheses = { key: 'hypotheses', name: 'Hypotheses', kind: 'other' };
const archive = { key: 'repo:R0003', name: 'Zemský archiv Opava', kind: 'archive' };
const WAITING = [
    { id: 'H0022', what: 'Čí syn je Jan Pálenský?', on: 'user', at, kind: 'hypothesis', section: 'decide', phase: 'todo', group: hypotheses, person: 'P0003', actions: [] },
    { id: 'T0480', what: 'Uložit snímky matriky N Kozlovice 1801–1830', on: 'user', at, kind: 'images', section: 'images', phase: 'todo', group: archive, actions: ['folder'] },
];

const items = () => [
    reviewItemOf('T0412', 'Najít křest Vojtěcha Pálenského v matrice Kozlovice 1801–1830', {
        persons: ['P0003'], proposal: reviewProposalOf('keep', 'Křest stále chybí.'),
    }),
    reviewItemOf('T0413', 'Napsat faře v Lomnici o Pálenských', { human: true, taskKind: 'letter', proposal: reviewProposalOf('drop', 'Odpověď už je ve stromu.') }),
    reviewItemOf('T0466', 'Najít sourozence Vojtěcha v Kozlovicích', {
        proposal: reviewProposalOf('reword', 'Rodiče jsou známí.', { text: 'Najít sourozence Vojtěcha – děti Jana Pálenského, Kozlovice 1795–1825' }),
    }),
    reviewItemOf('T0414', 'Projít sčítání 1880 Lomnice', { taskKind: 'census', changes: [{ kind: 'conflict', ref: 'X0021', at }] }),
];

const ov = (page: Page) => page.locator('#research-overview');
const band = (page: Page) => ov(page).locator('.rvw-head');
const row = (page: Page, task: string) => ov(page).locator(`li.rvw-item[data-id="${task}"]`);
const btn = (page: Page, task: string, what: string) => row(page, task).locator(`.hwr-actions button[data-do="${what}"]`);
const toast = (page: Page) => page.locator('.toast.show').last();

async function setup(page: Page, opts: { features?: string[]; review?: FakeReview } = {}): Promise<{ bridge: FakeBridge; review: FakeReview }> {
    const review = opts.review ?? fakeReview(items());
    await openResearch(page);
    const bridge = await fakeBridge(page, { features: opts.features ?? [...REVIEW_FEATURES, 'waiting.groups'], waiting: WAITING, review, treeGed: researchGed() });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    return { bridge, review };
}

async function openGroup(page: Page): Promise<void> {
    const head = band(page).locator('button.research-overview__waiting-group');
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
}

test.describe('tasks to reconsider in What waits', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    for (const agent of [false, true]) {
        test(`a search that finds only a task to reconsider is counted in the chips All and Decide${agent ? ', where the agent decides too' : ''} (spec 208)`, async ({ page }) => {
            const more = Array.from({ length: 10 }, (_, i) => reviewItemOf(`T${1000 + i}`, `Projít matriku Lomnice ${1800 + i}`, { human: true }));
            await setup(page, { review: fakeReview([...items(), ...more]), ...(agent ? { features: [...REVIEW_AGENT_FEATURES, 'waiting.groups'] } : {}) });
            const chip = (f: string) => ov(page).locator(`.research-overview__waiting-filters > [data-filter="${f}"]`);
            const field = ov(page).locator('#ov-sec-waiting input[type="search"], #ov-sec-waiting .research-overview__section-search input').first();
            await field.fill('Lomnice 1805');
            await expect(ov(page).locator('.research-overview__search-status')).toHaveText('Found 1 of 16');
            await expect(chip('all')).toHaveText('All 1');
            await expect(chip('decide')).toContainText('1');
            await expect(chip('images')).toContainText('0');
            // Another section picked: the task is still what a click on All would show.
            await chip('images').click();
            await expect(chip('all')).toHaveText('All 1');
            await chip('all').click();
            await field.fill('nic takového');
            await expect(chip('all')).toHaveText('All 0');
        });
    }

    test('the group under Decide after Hypotheses, its counts in the heading and the chip, its band and rows', async ({ page }) => {
        await setup(page);
        // The heading and the Decisions chip count every task (2 items + 4 tasks; 1 hypothesis + 4 tasks).
        await expect(ov(page).locator('.live-panel-heading-waiting .live-section__title')).toHaveText('Awaiting action · 6');
        await expect(ov(page).locator('.research-overview__waiting-filters [data-filter="decide"]')).toContainText('5');
        // After the hypotheses' group, before the archive's.
        const groups = ov(page).locator('.research-overview__waiting-grouphead button.research-overview__waiting-group');
        await expect(groups).toHaveCount(3);
        await expect(groups.nth(0)).toHaveAttribute('data-group', 'hypotheses');
        await expect(groups.nth(1)).toHaveAttribute('data-group', 'review');
        await expect(groups.nth(2)).toHaveAttribute('data-group', 'repo:R0003');
        await expect(band(page).locator('button.research-overview__waiting-group')).toHaveAttribute('aria-label', 'Tasks to reconsider · 4');
        await expect(band(page).locator('.rvw-sum')).toHaveText("4 tasks · 3 with the agent's proposal");
        await expect(band(page).locator('.rvw-changes')).toHaveText(/Hypothesis H0012 decided: B.*Conflict X0021 resolved/);
        await openGroup(page);
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(4);
        // A row: number and wording, its person, the change since, the proposal and its buttons (the proposal's first).
        await expect(row(page, 'T0412').locator('.rvw-what')).toHaveText('T0412 · Najít křest Vojtěcha Pálenského v matrice Kozlovice 1801–1830');
        await expect(row(page, 'T0412').locator('.rvw-person')).toHaveText('Jan Fíšek');
        await expect(row(page, 'T0412').locator('.rvw-change')).toContainText('Since created: hypothesis H0012 decided: B');
        await expect(row(page, 'T0412').locator('.rok-tag')).toHaveText('proposed by the agent: keep');
        await expect(row(page, 'T0412').locator('.hwr-actions button')).toHaveText(['Keep', 'Drop']);
        await expect(row(page, 'T0412').locator('.hwr-actions button').first()).toHaveClass(/hwr-accept/);
        // A person's task says it; the reword shows the new wording's diff; one without a proposal says what can be done.
        await expect(row(page, 'T0413').locator('.rvw-human')).toHaveText("a person's task – stays in the queue");
        await expect(row(page, 'T0413').locator('.hwr-actions button')).toHaveText(['Drop', 'Keep']);
        await expect(row(page, 'T0466').locator('.rvw-new del')).toHaveText('v Kozlovicích');
        await expect(row(page, 'T0466').locator('.rvw-new ins')).toHaveText('– děti Jana Pálenského, Kozlovice 1795–1825');
        await expect(row(page, 'T0466').locator('.hwr-actions button')).toHaveText(['Reword', 'Keep', 'Drop']);
        await expect(row(page, 'T0414').locator('.rvw-note')).toHaveText('No proposal – reconsider with the agent or decide now.');
        await expect(row(page, 'T0414').locator('.hwr-actions button.hwr-accept')).toHaveCount(0);
        // The hypothesis' link in the band opens nothing without the hypothesis in the tree: a plain number then.
        await expect(row(page, 'T0414').locator('.rvw-change')).toContainText('conflict X0021 resolved');
    });

    test('Keep and Drop through the bridge: the row leaves, the toast says it with Undo', async ({ page }) => {
        const { review } = await setup(page);
        await openGroup(page);
        const rev = review.rev;
        await btn(page, 'T0412', 'keep').click();
        await expect(row(page, 'T0412')).toHaveCount(0);
        expect(review.posts.at(-1)).toEqual({ do: 'proposal', tasks: ['T0412'], expect: rev });
        await expect(toast(page)).toContainText('Task T0412 kept.');
        await expect(band(page).locator('.rvw-sum')).toHaveText("3 tasks · 2 with the agent's proposal");
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await expect(row(page, 'T0412')).toHaveCount(1);
        expect(review.undos).toHaveLength(1);
        // Dropped without a proposal: do drop.
        await btn(page, 'T0414', 'drop').click();
        await expect(row(page, 'T0414')).toHaveCount(0);
        expect(review.posts.at(-1)).toMatchObject({ do: 'drop', tasks: ['T0414'] });
        await expect(toast(page)).toContainText('Task T0414 dropped.');
    });

    test("a person's task asks in its row before it is dropped; Escape cancels", async ({ page }) => {
        const { review } = await setup(page);
        await openGroup(page);
        await btn(page, 'T0413', 'drop').click();
        const ask = row(page, 'T0413').locator('.rvw-ask');
        await expect(ask).toContainText("Drop the person's task T0413? It leaves the queue too.");
        await expect(ask.locator('button.rvw-go')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(ask).toHaveCount(0);
        expect(review.posts).toHaveLength(0);
        await btn(page, 'T0413', 'drop').click();
        await row(page, 'T0413').locator('.rvw-ask button.rvw-go').click();
        await expect(row(page, 'T0413')).toHaveCount(0);
        expect(review.posts.at(-1)).toMatchObject({ do: 'proposal', tasks: ['T0413'] });
        await expect(toast(page)).toContainText('Task T0413 dropped.');
    });

    test('a list changed meanwhile is read again; the agent at work on a task is said at its row', async ({ page }) => {
        const { review } = await setup(page);
        await openGroup(page);
        const reads = review.reads;
        // The research's list moved on without the app hearing it: the write is refused, the list read again.
        bumpReview(review);
        await btn(page, 'T0466', 'keep').click();
        await expect(row(page, 'T0466').locator('.dbk-line--refused')).toHaveText('The list changed meanwhile – loaded again.');
        await expect.poll(() => review.reads).toBeGreaterThan(reads);
        review.replies.push(reviewRefusal(409, 'queue.doing'));
        await btn(page, 'T0414', 'drop').click();
        await expect(row(page, 'T0414').locator('.dbk-line--refused')).toHaveText('The agent is working on the task; it can be decided when it is done.');
        await expect(row(page, 'T0414')).toHaveCount(1);
    });

    test('the group goes with its last task; without task.review nothing new', async ({ page }) => {
        const { review } = await setup(page, { review: fakeReview([reviewItemOf('T0412', 'Najít křest Vojtěcha Pálenského', { proposal: reviewProposalOf('keep', 'Křest chybí.') })]) });
        // A lone task: its group open.
        await expect(row(page, 'T0412')).toHaveCount(1);
        await btn(page, 'T0412', 'keep').click();
        await expect(toast(page)).toContainText('Task T0412 kept.');
        await expect(band(page)).toHaveCount(0);
        await expect(ov(page).locator('.live-panel-heading-waiting .live-section__title')).toHaveText('Awaiting action · 2');
        expect(review.items).toHaveLength(0);
    });

    test('many tasks: 20 rows, "20 more ›", past the research\'s 500 the rest in the terminal', async ({ page }) => {
        const many = Array.from({ length: 505 }, (_, i) => reviewItemOf(`T${String(1000 + i)}`, `Projít matriku Lomnice ${1800 + i}`));
        await setup(page, { review: fakeReview(many) });
        await openGroup(page);
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(20);
        const more = ov(page).locator('.rvw-moreline');
        await expect(more).toHaveText('20 more › · And 5 more in the terminal: strom task list --review');
        await expect(more.locator('code')).toHaveText('strom task list --review');
        await more.getByRole('button', { name: '20 more ›' }).click();
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(40);
        // The band's summary as before: every task counted.
        await expect(band(page).locator('.rvw-sum')).toHaveText('505 tasks · no proposals');
    });

    test('an older research: a search that finds only tasks to reconsider counts them, no "nothing found"', async ({ page }) => {
        const many = Array.from({ length: 12 }, (_, i) => reviewItemOf(`T${1000 + i}`, `Projít matriku Lomnice ${1800 + i}`));
        await setup(page, { review: fakeReview(many) });
        const field = ov(page).locator('#ov-sec-waiting .research-overview__section-search input').first();
        await field.fill('Lomnice 1805');
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(1);
        await expect(ov(page).locator('.research-overview__search-status')).toHaveText('Found 1 of 14');
        await expect(ov(page).locator('.research-overview__search-empty')).toHaveCount(0);
        await field.fill('zcela jiné');
        await expect(ov(page).locator('.research-overview__search-empty')).toBeVisible();
    });

    test('without task.review: no group, no count', async ({ page }) => {
        const { review } = await setup(page, { features: ['waiting.groups'] });
        await expect(ov(page).locator('.research-overview__waiting-grouphead')).toHaveCount(2);
        await expect(band(page)).toHaveCount(0);
        await expect(ov(page).locator('.live-panel-heading-waiting .live-section__title')).toHaveText('Awaiting action · 2');
        expect(review.reads).toBe(0);
    });
});
