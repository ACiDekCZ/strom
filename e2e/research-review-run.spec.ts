import { test, expect, Locator, Page } from '@playwright/test';
import {
    fakeBridge, fakeReview, links, openResearch, poll, researchGed, REVIEW_FEATURES, reviewItemOf, reviewProposalOf, reviewRefusal, setReviewRun,
    type FakeBridge, type FakeReview,
} from './research-bridge.js';

/**
 * Reconsider with the agent (spec 194 U4 §1, §6 F0): the band's button with the AI badge and the estimate
 * (`POST review/run {dry}`), the run asked through the bridge (no terminal), its state under the band (waiting,
 * n of N, the research's own run, stopping, not finished), Stop, the row the agent is on, one toast when the
 * proposals are ready; no agent (F0, also after the 403); busy said with Try again; nothing without
 * `task.review.run`; in the overview's own window the run is asked by the main window. D1 (Milan 18. 12.): no run
 * at work and the research taking `work?do=tasks&task=`: the button carries AI + the terminal and the run starts at
 * once in the research's terminal; a waiting run offers "Start now" (AI + the terminal). Invented data (T04xx).
 */

const ACCEPTS = { sync: { auto: 'off' }, sources: true, verified: true, media: null };

const items = () => [
    reviewItemOf('T0412', 'Najít křest Vojtěcha Pálenského v matrice Kozlovice 1801–1830', {
        persons: ['P0003'], proposal: reviewProposalOf('keep', 'Křest stále chybí.'),
    }),
    reviewItemOf('T0414', 'Projít sčítání 1880 Lomnice', { taskKind: 'census' }),
    reviewItemOf('T0415', 'Najít oddací záznam Jana Pálenského v Lomnici', { taskKind: 'marriage' }),
];

const ov = (page: Page) => page.locator('#research-overview');
const band = (page: Page) => ov(page).locator('.rvw-head');
const runBtn = (page: Page) => band(page).locator('button.rvw-run');
const runLine = (page: Page) => band(page).locator('.rvw-runline');
const row = (page: Page, task: string) => ov(page).locator(`li.rvw-item[data-id="${task}"]`);
const toasts = (page: Page, text: string) => page.locator('.toast.show', { hasText: text });

/** A research whose `work` link takes exactly these tasks (D1: a run may start at once in its terminal). */
const NOW_FEATURES = [...REVIEW_FEATURES, 'waiting.groups', 'work.link', 'work.tasks'];
const NOW_LINKS = ['send', 'open', 'live', 'app', 'setup', 'work'];

async function setup(page: Page, opts: {
    features?: string[]; review?: FakeReview; accepts?: Record<string, unknown>; links?: string[]; statusExtra?: Record<string, unknown>;
} = {}): Promise<{ bridge: FakeBridge; review: FakeReview }> {
    const review = opts.review ?? fakeReview(items());
    await openResearch(page);
    const bridge = await fakeBridge(page, {
        features: opts.features ?? [...REVIEW_FEATURES, 'waiting.groups'], review, treeGed: researchGed(), accepts: opts.accepts ?? ACCEPTS,
        ...(opts.links ? { links: opts.links } : {}), ...(opts.statusExtra ? { statusExtra: opts.statusExtra } : {}),
    });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
    return { bridge, review };
}

/** The status read again until it shows: while an ask is on its way (after a Stop, the app's own), `poll` asks nothing and that one brings the state before. */
async function pollFor(page: Page, shown: () => Promise<void>): Promise<void> {
    await expect(async () => {
        await poll(page);
        await shown();
    }).toPass({ timeout: 15_000 });
}
const pollUntil = (page: Page, where: Locator, text: string) => pollFor(page, () => expect(where).toHaveText(text, { timeout: 1000 }));

async function openGroup(page: Page): Promise<void> {
    const head = band(page).locator('button.research-overview__waiting-group');
    if (await head.getAttribute('aria-expanded') === 'false') await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true');
}

test.describe('reconsider with the agent', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('the estimate, the run asked through the bridge, waiting → n of N with Stop → done: one toast', async ({ page }) => {
        const { review } = await setup(page);
        // The AI badge alone (through the bridge, no terminal), the estimate asked once for the list's print.
        await expect(runBtn(page)).toBeEnabled();
        await expect(runBtn(page).locator('.research-ai-badge')).toHaveCount(1);
        await expect(runBtn(page)).toContainText('Reconsider with the agent');
        await expect(band(page).locator('.rvw-est')).toHaveText('about 3–6 min');
        expect(review.runs).toEqual([{ dry: true }]);
        await expect(runLine(page)).toHaveCount(0);

        await runBtn(page).click();
        await expect.poll(() => review.runs.length).toBe(2);
        expect(review.runs[1]).toEqual({});
        await expect(runLine(page)).toHaveText('The review waits to start…');
        await expect(runBtn(page)).toBeDisabled();
        await expect(band(page).locator('.rvw-est')).toHaveCount(0);

        // At work on T0414: bold "n of N" with Stop; the row says the agent is on it, its buttons stay (N13).
        setReviewRun(review, 'running', { done: 0, total: 2, current: 'T0414' });
        await pollUntil(page, runLine(page).locator('b'), 'Reconsidering 0 of 2');
        await expect(runLine(page).locator('button.rvw-stop')).toHaveText('Stop');
        await openGroup(page);
        await expect(row(page, 'T0414').locator('.rvw-agentrow')).toHaveText('The agent is reconsidering it now…');
        await expect(row(page, 'T0414').locator('.hwr-actions button[data-do="keep"]')).toBeEnabled();
        await expect(row(page, 'T0415').locator('.rvw-agentrow')).toHaveCount(0);
        await expect(row(page, 'T0415').locator('.rvw-note')).toHaveText("Waiting for the agent's proposal.");

        // Done: one toast, not again with the next status.
        setReviewRun(review, 'done', { done: 2, total: 2 });
        await pollFor(page, () => expect(toasts(page, 'Proposals for 2 tasks are ready.')).toHaveCount(1, { timeout: 1000 }));
        await poll(page);
        await expect(toasts(page, 'Proposals for 2 tasks are ready.')).toHaveCount(1);
        await expect(runLine(page)).toHaveCount(0);
    });

    test("the research's own run, Stop, then not finished with its reason", async ({ page }) => {
        const review = fakeReview(items());
        setReviewRun(review, 'running', { done: 1, total: 2 });
        await setup(page, { review });
        await expect(runLine(page).locator('b')).toHaveText('The research reconsiders before its next work: 1 of 2');
        await expect(runBtn(page)).toBeDisabled();
        await runLine(page).locator('button.rvw-stop').click();
        await expect.poll(() => review.stops).toBe(1);
        await expect(runLine(page)).toHaveText('Stopping – the task in progress is finished…');
        setReviewRun(review, 'stopped', { reason: 'Stopped from the app.' });
        await pollFor(page, () => expect(runLine(page)).toHaveClass(/rvw-line--warn/, { timeout: 1000 }));
        await expect(runLine(page)).toContainText('Review not finished:');
        await expect(runLine(page)).toContainText('Stopped from the app.');
        await expect(runBtn(page)).toBeEnabled();
        // Stopped is no "done": no toast.
        await expect(toasts(page, 'are ready')).toHaveCount(0);
    });

    test('no agent: F0 in place of the button, also after the research refuses for want of one', async ({ page }) => {
        await setup(page, { accepts: { ...ACCEPTS, agentHere: false } });
        await expect(runBtn(page)).toHaveCount(0);
        await expect(runLine(page)).toHaveText('Reconsider with the agent: this research has no agent now (an agent is to be chosen).');
    });

    test('the 403 review.agentless says F0; busy says it with Try again', async ({ page }) => {
        const { review } = await setup(page);
        await expect(band(page).locator('.rvw-est')).toBeVisible();
        review.replies.push(reviewRefusal(503, 'research.busy'));
        await runBtn(page).click();
        const busy = page.locator('.toast.show', { hasText: 'Reconsider with the agent' });
        await expect(busy).toHaveCount(1);
        await expect(busy.locator('button', { hasText: 'Try again' })).toBeVisible();
        await expect(runBtn(page)).toBeEnabled();
        review.agentless = true;
        await runBtn(page).click();
        await expect(runLine(page)).toHaveText('Reconsider with the agent: this research has no agent now (an agent is to be chosen).');
        await expect(runBtn(page)).toHaveCount(0);
    });

    test('without task.review.run: no button, no estimate asked', async ({ page }) => {
        const { review } = await setup(page, { features: ['task.review', 'waiting.groups'] });
        await expect(band(page)).toBeVisible();
        await expect(runBtn(page)).toHaveCount(0);
        await expect(runLine(page)).toHaveCount(0);
        expect(review.runs).toEqual([]);
    });

    test('D1: no run at work: AI + the terminal, the run starts at once in the research terminal on its task', async ({ page }) => {
        const { review } = await setup(page, { features: NOW_FEATURES, links: NOW_LINKS });
        await expect(runBtn(page)).toBeEnabled();
        await expect(runBtn(page).locator('.research-ai-badge')).toHaveCount(1);
        await expect(runBtn(page).locator('.research-open-mark')).toHaveCount(1);
        await runBtn(page).click();
        await expect.poll(() => review.runs.filter(r => !('dry' in r)).length).toBe(1);
        const task = String(review.run?.task);
        await expect.poll(() => links(page)).toContainEqual(
            expect.stringMatching(new RegExp(`^strom-research://work\\?tree=[0-9a-f-]+&do=tasks&task=${task}$`)));
        await expect(runLine(page)).toHaveText('The review is starting in the research terminal…');
        await expect(runLine(page).locator('button.rvw-now')).toHaveCount(0);
    });

    test('D1: the research says a run cannot take it now: no terminal, the waiting line offers Start now', async ({ page }) => {
        const review = fakeReview(items());
        review.now = { can: false, why: 'limit' };
        await setup(page, { features: NOW_FEATURES, links: NOW_LINKS, review });
        await expect(runBtn(page).locator('.research-open-mark')).toHaveCount(1);
        await runBtn(page).click();
        await expect(runLine(page)).toContainText('The review waits to start…');
        expect((await links(page)).filter(l => l.startsWith('strom-research://work'))).toEqual([]);
        const now = runLine(page).locator('button.rvw-now');
        await expect(now).toContainText('Start now');
        await expect(now.locator('.research-ai-badge')).toHaveCount(1);
        await expect(now.locator('.research-open-mark')).toHaveCount(1);
        await now.click();
        const task = String(review.run?.task);
        await expect.poll(() => links(page)).toContainEqual(expect.stringMatching(new RegExp(`&do=tasks&task=${task}$`)));
        await expect(runLine(page)).toHaveText('The review is starting in the research terminal…');
    });

    test('D1: an agent at work: through the bridge with the AI badge alone; a waiting run of the research offers Start now', async ({ page }) => {
        const working = [{ who: 'agent-matriky', since: new Date().toISOString(), task: 'T0101 Matriky', person: 'P0001' }];
        const review = fakeReview(items());
        review.working = 1;
        const { review: r } = await setup(page, { features: NOW_FEATURES, links: NOW_LINKS, review, statusExtra: { working } });
        await expect(runBtn(page).locator('.research-ai-badge')).toHaveCount(1);
        await expect(runBtn(page).locator('.research-open-mark')).toHaveCount(0);
        await runBtn(page).click();
        await expect.poll(() => r.runs.filter(x => !('dry' in x)).length).toBe(1);
        await expect(runLine(page)).toContainText('The review waits to start…');
        expect((await links(page)).filter(l => l.startsWith('strom-research://work'))).toEqual([]);
        await expect(runLine(page).locator('button.rvw-now')).toContainText('Start now');
    });

    test('D1: without work.tasks: the waiting line has no Start now', async ({ page }) => {
        const review = fakeReview(items());
        setReviewRun(review, 'queued', { total: 2 });
        await setup(page, { features: [...REVIEW_FEATURES, 'waiting.groups', 'work.link'], links: NOW_LINKS, review });
        await expect(runLine(page)).toHaveText('The review waits to start…');
        await expect(runLine(page).locator('button.rvw-now')).toHaveCount(0);
    });

    test('D1: the phone-wide sheet (390): no terminal, the button through the bridge as before, no Start now', async ({ page }) => {
        await page.setViewportSize({ width: 390, height: 844 });
        const { review } = await setup(page, { features: NOW_FEATURES, links: NOW_LINKS });
        await expect(runBtn(page).locator('.research-ai-badge')).toHaveCount(1);
        await expect(runBtn(page).locator('.research-open-mark')).toHaveCount(0);
        await runBtn(page).click();
        await expect.poll(() => review.runs.filter(r => !('dry' in r)).length).toBe(1);
        await expect(runLine(page)).toHaveText('The review waits to start…');
        expect((await links(page)).filter(l => l.startsWith('strom-research://work'))).toEqual([]);
    });

    test("the overview's own window: the estimate and the run asked by the main window", async ({ page }) => {
        const { review } = await setup(page);
        const winBtn = ov(page).locator('.research-overview__head .research-overview__window');
        const [popup] = await Promise.all([page.waitForEvent('popup'), winBtn.click()]);
        await popup.waitForLoadState('domcontentloaded');
        const pov = popup.locator('#research-overview.research-overview--window');
        await expect(pov).toBeVisible();
        const pband = pov.locator('.rvw-head');
        // Asked of the main window (again at a redraw when it did not answer yet).
        await pollUntil(page, pband.locator('.rvw-est'), 'about 3–6 min');
        await pband.locator('button.rvw-run').click();
        await expect.poll(() => review.runs.filter(r => !('dry' in r)).length).toBe(1);
        await expect(pband.locator('.rvw-runline')).toHaveText('The review waits to start…');
        setReviewRun(review, 'running', { done: 0, total: 2 });
        // Asked here: "Reconsidering", not the research's own run.
        await pollUntil(page, pband.locator('.rvw-runline b'), 'Reconsidering 0 of 2');
        await popup.close();
    });
});
