import { test, expect, Page } from '@playwright/test';
import {
    fakeBridge, fakeReview, openResearch, poll, researchGed, REVIEW_FEATURES, reviewItemOf, reviewProposalOf, reviewRefusal,
    type FakeBridge, type FakeReview,
} from './research-bridge.js';
import { DECIDE_FEATURES, setupConflict } from './research-conflict.js';

/**
 * Tasks to reconsider decided several at once (spec 194 U4 §3): "All as proposed" asks in the band with what the
 * proposals do counted, one write without tasks, the skipped ones stay with their reason, one toast with Undo takes the
 * whole write back; the selection as Hypotheses have it (boxes, "Select all", the bar with As proposed / Keep / Drop),
 * a person's task skipped when several are dropped, one group at a time, the bar held at the bottom on a phone.
 * Invented data (the Pálenští, T04xx, H0012).
 */

const at = '2026-12-17T14:05:00Z';
const hypotheses = { key: 'hypotheses', name: 'Hypotheses', kind: 'other' };
const WAITING = [
    { id: 'H0022', what: 'Čí syn je Jan Pálenský?', on: 'user', at, kind: 'hypothesis', section: 'decide', phase: 'todo', group: hypotheses, person: 'P0003', actions: [] },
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
const box = (page: Page, task: string) => row(page, task).locator('input.dbk-box');
const bar = (page: Page) => ov(page).locator('.dbk-bar[data-group="review"]');
const toast = (page: Page) => page.locator('.toast.show').last();

async function setup(page: Page, opts: { review?: FakeReview } = {}): Promise<{ bridge: FakeBridge; review: FakeReview }> {
    const review = opts.review ?? fakeReview(items());
    await openResearch(page);
    const bridge = await fakeBridge(page, { features: [...REVIEW_FEATURES, 'waiting.groups'], waiting: WAITING, review, treeGed: researchGed() });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    await openGroup(page);
    return { bridge, review };
}

async function openGroup(page: Page): Promise<void> {
    const head = band(page).locator('button.research-overview__waiting-group');
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
}

test.describe('tasks to reconsider, several at once', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('All as proposed asks in the band; Apply writes once, the skipped stay with their reason, Undo takes all back', async ({ page }) => {
        const { review } = await setup(page);
        const all = band(page).locator('button.rvw-all');
        await expect(all).toHaveText('All as proposed');
        // Asked in place: what the proposals do, counted, the skipped ones (a person's task to drop, one without a proposal).
        await all.click();
        const ask = band(page).locator('.rvw-confirm');
        await expect(ask.locator('.research-overview__retry-question')).toHaveText('Apply the proposals for 2 tasks? Keep 1 · Reword 1 · Skipped: 2.');
        await expect(ask.locator('button.rvw-all-yes')).toBeFocused();
        // Escape cancels, nothing written.
        await page.keyboard.press('Escape');
        await expect(ask).toHaveCount(0);
        await expect(all).toBeFocused();
        expect(review.posts).toHaveLength(0);
        // Apply: one write without tasks, with the list's print.
        const rev = review.rev;
        await all.click();
        await ask.locator('button.rvw-all-yes').click();
        await expect(row(page, 'T0412')).toHaveCount(0);
        await expect(row(page, 'T0466')).toHaveCount(0);
        expect(review.posts).toEqual([{ do: 'proposal', expect: rev }]);
        await expect(toast(page)).toContainText('Done as proposed: 2 tasks.');
        await expect(row(page, 'T0413').locator('.rvw-skipped')).toHaveText("Skipped: a person's task is dropped or merged only one by one.");
        await expect(row(page, 'T0414').locator('.rvw-skipped')).toHaveText('Skipped: no proposal.');
        await expect(band(page).locator('.rvw-sum')).toHaveText("2 tasks · 1 with the agent's proposal");
        // Undo: the whole write back in one.
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await expect(row(page, 'T0412')).toHaveCount(1);
        await expect(row(page, 'T0466')).toHaveCount(1);
        expect(review.undos).toHaveLength(1);
        await expect(ov(page).locator('.rvw-skipped')).toHaveCount(0);
    });

    test('All as proposed refused: a list changed meanwhile is read again and said', async ({ page }) => {
        const { review } = await setup(page);
        review.replies.push(reviewRefusal(409, 'review.changed', { rev: review.rev }));
        const reads = review.reads;
        await band(page).locator('button.rvw-all').click();
        await band(page).locator('button.rvw-all-yes').click();
        await expect(toast(page)).toContainText('The list changed meanwhile – loaded again.');
        await expect.poll(() => review.reads).toBeGreaterThan(reads);
        await expect(row(page, 'T0412')).toHaveCount(1);
    });

    test('the selection: boxes, Select all, the bar; Keep with the tasks; Drop skips a person\'s task', async ({ page }) => {
        const { review } = await setup(page);
        await expect(ov(page).locator('li.rvw-item input.dbk-box')).toHaveCount(4);
        await expect(ov(page).locator('.dbk-head .hp2-all-text')).toHaveText('Select all tasks to reconsider');
        await box(page, 'T0412').check();
        await box(page, 'T0413').check();
        await expect(bar(page).locator('.dbk-count strong')).toHaveText('2 selected');
        await expect(bar(page).locator('.dbk-choice')).toHaveText(['As proposed', 'Keep', 'Drop']);
        await expect(bar(page).locator('.dbk-choice[data-choice="proposal"]')).toHaveAttribute('aria-checked', 'true');
        // No reason field: the change that marked them is the reason.
        await expect(bar(page).locator('.dbk-reason')).toHaveCount(0);
        await expect(bar(page).locator('.dbk-sum')).toContainText("Keep 1. A person's task T0413 is skipped");
        // Drop: the person's task skipped (only one by one, in its row).
        await bar(page).locator('.dbk-choice[data-choice="drop"]').click();
        await expect(bar(page).locator('.dbk-sum')).toHaveText("Drop 1. A person's task T0413 is skipped: it is dropped only one by one.");
        await bar(page).locator('button.dbk-run').click();
        await expect(row(page, 'T0412')).toHaveCount(0);
        expect(review.posts.at(-1)).toMatchObject({ do: 'drop', tasks: ['T0412'] });
        await expect(toast(page)).toContainText('Dropped: 1 task.');
        await expect(row(page, 'T0413').locator('.rvw-skipped')).toHaveText("Skipped: a person's task is dropped or merged only one by one.");
        await expect(bar(page)).toHaveCount(0);
        // Select all, then Keep: every one with its task.
        await ov(page).locator('.dbk-head input.hp2-all-box').check();
        await expect(bar(page).locator('.dbk-count strong')).toHaveText('3 selected');
        await bar(page).locator('.dbk-choice[data-choice="keep"]').click();
        await expect(bar(page).locator('.dbk-sum')).toHaveText('Keep 3');
        await bar(page).locator('button.dbk-run').click();
        await expect(ov(page).locator('li.rvw-item')).toHaveCount(0);
        expect(review.posts.at(-1)).toMatchObject({ do: 'keep', tasks: ['T0413', 'T0466', 'T0414'] });
        await expect(toast(page)).toContainText('Kept: 3 tasks.');
    });

    test('a phone: the bar held at the bottom of the overview', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        await setup(page);
        await box(page, 'T0412').check();
        await expect(bar(page)).toHaveClass(/dbk-bar--sheet/);
        await expect(bar(page).locator('button.dbk-run')).toBeVisible();
    });

    test('a phone held sideways: the bar\'s choices each on one line (sized by their labels)', async ({ page }) => {
        await page.setViewportSize({ width: 844, height: 390 });
        await setup(page);
        await box(page, 'T0412').check();
        const choices = bar(page).locator('.dbk-choice');
        await expect(choices).toHaveText(['As proposed', 'Keep', 'Drop']);
        // A label of two lines (from a zero flex basis in a bar with room to spare) has two line tops.
        const lines = await choices.evaluateAll(els => els.map(e => {
            const r = document.createRange();
            r.selectNodeContents(e);
            return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size;
        }));
        expect(lines).toEqual([1, 1, 1]);
    });
});

test.describe('tasks to reconsider and the other groups', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    const HYPOS = [
        '1 _STROM_HYPO H0022', '2 TITL Čí syn je Jan Fíšek?', '2 STAT open', '2 _PICK Y', '2 _PROP B', '3 DECI Křestní záznam jmenuje Annu.',
        '2 _VAR A', '3 TITL Syn Josefa Fíška', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0001@',
        '2 _VAR B', '3 TITL Syn Anny', '3 _LINK child', '4 _PERS @P0003@', '4 _PAR @P0002@',
    ];

    test('one group at a time: picked tasks switch the hypotheses\' boxes off, and back', async ({ page }) => {
        const s = await setupConflict(page, { features: [...DECIDE_FEATURES, 'waiting.groups', 'decide.bulk', ...REVIEW_FEATURES], opened: { janFacts: HYPOS } });
        s.bridge.waiting = [{ id: 'H0022', what: 'Čí syn je Jan Fíšek?', on: 'user', at, kind: 'hypothesis', section: 'decide', phase: 'todo', group: hypotheses, person: 'P0003', actions: [], proposal: 'B', pick: true }];
        s.bridge.review = fakeReview(items());
        await poll(page);
        await page.evaluate(() => window.Strom.UI.openResearchOverview());
        await expect(ov(page)).toBeVisible();
        for (const name of ['Hypotheses', 'Tasks to reconsider']) {
            const head = ov(page).getByRole('button', { name: new RegExp(`^${name} · \\d+`) });
            if (await head.getAttribute('aria-expanded') === 'false') await head.click();
        }
        const hypoBox = ov(page).locator('li.research-overview__waiting-item[data-id="H0022"] input.dbk-box');
        await expect(hypoBox).toBeEnabled();
        await box(page, 'T0412').check();
        await expect(hypoBox).toBeDisabled();
        await expect(ov(page).locator('.dbk-one')).toHaveText('Only one group can be selected at a time: first decide or clear the selection in Tasks to reconsider.');
        await bar(page).locator('.dbk-clear').click();
        await expect(hypoBox).toBeEnabled();
        await hypoBox.check();
        await expect(box(page, 'T0412')).toBeDisabled();
        await expect(ov(page).locator('.rvw-list .dbk-one')).toHaveText('Only one group can be selected at a time: first decide or clear the selection in Hypotheses.');
    });
});
