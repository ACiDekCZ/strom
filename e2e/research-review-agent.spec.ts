import { test, expect, Page } from '@playwright/test';
import {
    bumpReview, fakeBridge, fakeReview, openResearch, poll, researchGed, REVIEW_AGENT_FEATURES, REVIEW_FEATURES, reviewDecidedOf, reviewItemOf,
    reviewProposalOf, reviewRefusal, type FakeReview,
} from './research-bridge.js';

/**
 * Tasks to reconsider where the agent decides by itself (spec 194 K6.2, K6.6–K6.8, `task.review.agent`): "Decided by
 * the agent" with its reason and Undo, only what waits for a person counted, the choice's name; an older research as
 * before. And the rows after the undo of the last decision (1223 C1). Invented data (the Pálenští, T04xx).
 */

const archive = { key: 'repo:R0003', name: 'Zemský archiv Opava', kind: 'archive' };
const IMAGES = { id: 'T0480', what: 'Uložit snímky matriky N Kozlovice 1801–1830', on: 'user', at: '2026-12-17T14:05:00Z', kind: 'images', section: 'images', phase: 'todo', group: archive, actions: ['folder'] };
const LONG = 'Dohledat oddací záznam Bartoloměje Pálenského a Kateřiny Kozlovské v matrice Frenštát pod Radhoštěm-Trojanovice 1784–1820';

const marked = () => [
    reviewItemOf('T0412', 'Najít křest Vojtěcha Pálenského', { persons: ['P0003'], proposal: reviewProposalOf('drop', 'Matrika se nejspíš nedochovala.', { unsure: true }) }),
    reviewItemOf('T0414', 'Projít sčítání 1880 Lomnice', { taskKind: 'census' }),
];
const decided = () => [
    reviewDecidedOf('T0420', LONG, 'dropped', 'Oddací záznam je už ve stromu doložený.', { undo: 'rv-mq3k2a-0001', persons: ['P0003'] }),
    reviewDecidedOf('T0421', 'Najít sourozence Vojtěcha – děti Jana', 'reworded', 'Rodiče jsou známí.', { was: 'Najít sourozence Vojtěcha v Kozlovicích', undo: 'rv-mq3k2a-0002' }),
    reviewDecidedOf('T0422', 'Najít křest Vojtěcha', 'merged', 'Stejná práce.', { into: 'T0412' }),
];

const ov = (page: Page) => page.locator('#research-overview');
const heading = (page: Page) => ov(page).locator('.live-panel-heading-waiting .live-section__title');
const band = (page: Page, key: string) => ov(page).locator(`button.research-overview__waiting-group[data-group="${key}"]`);
const row = (page: Page, task: string) => ov(page).locator(`li.rvw-item:not(.rvw-ditem)[data-id="${task}"]`);
const drow = (page: Page, task: string) => ov(page).locator(`li.rvw-ditem[data-id="${task}"]`);
const toast = (page: Page) => page.locator('.toast.show').last();

async function setup(page: Page, review: FakeReview, features: readonly string[] = REVIEW_AGENT_FEATURES, waiting: unknown[] = [IMAGES]): Promise<void> {
    await openResearch(page);
    await fakeBridge(page, { features: [...features, 'waiting.groups'], waiting: waiting as never, review, treeGed: researchGed() });
    await poll(page);
    await page.evaluate(() => window.Strom.UI.openResearchOverview());
    await expect(ov(page)).toBeVisible();
}

async function open(page: Page, key: string): Promise<void> {
    if (await band(page, key).getAttribute('aria-expanded') === 'false') await band(page, key).click();
    await expect(band(page, key)).toHaveAttribute('aria-expanded', 'true');
}

test.describe('decided by the agent', () => {
    test.use({ locale: 'en-US', viewport: { width: 1440, height: 900 } });

    test('the list with what became of each task and why; only what waits for a person counts', async ({ page }) => {
        await setup(page, fakeReview(marked(), { decides: 'agent', decided: decided() }));
        // One item and one task for a person: the other marked one is the agent's, the decided ones wait for nothing.
        await expect(heading(page)).toHaveText('Awaiting action · 2');
        await expect(ov(page).locator('.research-overview__waiting-filters [data-filter="all"]')).toContainText('2');
        await expect(ov(page).locator('.research-overview__waiting-filters [data-filter="decide"]')).toContainText('1');
        await expect(band(page, 'review')).toHaveAttribute('aria-label', 'Tasks to reconsider · 1');
        await expect(ov(page).locator('.rvw-head[data-group="review"] .rvw-sum')).toHaveText("2 tasks · 1 with the agent's proposal1 for the agent to decide");
        await open(page, 'review');
        await expect(row(page, 'T0412').locator('.rvw-unsure')).toHaveText('The agent is not sure:');
        await expect(row(page, 'T0414').locator('.rvw-note')).toContainText('The agent decides it at its next run');
        await expect(band(page, 'reviewDecided')).toHaveAttribute('aria-label', 'Decided by the agent · 3');
        await expect(drow(page, 'T0420')).toHaveCount(0);
        await open(page, 'reviewDecided');
        await expect(drow(page, 'T0420').locator('.rok-tag')).toHaveText('decided by the agent: dropped');
        await expect(drow(page, 'T0420').locator('.rvw-why')).toContainText('Oddací záznam je už ve stromu doložený.');
        await expect(drow(page, 'T0420').locator('.rvw-person')).toHaveText('Jan Fíšek');
        await expect(drow(page, 'T0421').locator('.rvw-new del')).toHaveText('v Kozlovicích');
        await expect(drow(page, 'T0422').locator('.rok-tag')).toHaveText('decided by the agent: merged with T0412');
        // The task changed since: said, no Undo.
        await expect(drow(page, 'T0422').locator('button.rvw-undo')).toHaveCount(0);
        await expect(drow(page, 'T0422').locator('.rvw-note')).toContainText('Undo is no longer possible');
    });

    test('Undo: the task waits for a person again; too late is said; a refusal stays at the row', async ({ page }) => {
        const review = fakeReview([], { decides: 'agent', decided: decided() });
        await setup(page, review, REVIEW_AGENT_FEATURES, []);
        // Nothing waits: only the list, no "To do · 0" over it.
        await expect(heading(page)).toHaveText('Awaiting action · 0');
        await expect(ov(page).locator('.research-overview__phase-head')).toHaveCount(0);
        await expect(band(page, 'review')).toHaveCount(0);
        await open(page, 'reviewDecided');
        // Refused: said at the row, whose Undo stays.
        review.replies.push(reviewRefusal(403, 'review.read-only'));
        await drow(page, 'T0420').locator('button.rvw-undo').click();
        await expect(drow(page, 'T0420').locator('.dbk-line--refused')).toBeVisible();
        // Busy twice: said so, not that the research does not run (1224); Undo stays.
        review.replies.push(reviewRefusal(503, 'research.busy'), reviewRefusal(503, 'research.busy'));
        await drow(page, 'T0420').locator('button.rvw-undo').click();
        await expect(drow(page, 'T0420').locator('.dbk-line--refused')).toContainText('The research is busy. It can be tried again in a moment.');
        // Busy: waited out without another press.
        review.replies.push(reviewRefusal(503, 'research.busy'));
        await drow(page, 'T0420').locator('button.rvw-undo').click();
        await expect(drow(page, 'T0420')).toHaveCount(0);
        expect(review.undos).toEqual(Array(5).fill({ undo: 'rv-mq3k2a-0001' }));
        await expect(toast(page)).toContainText("The agent's decision on task T0420 was taken back");
        await expect(heading(page)).toHaveText('Awaiting action · 1');
        await open(page, 'review');
        await expect(row(page, 'T0420').locator('.rvw-human')).toContainText('a person decides');
        await expect(row(page, 'T0420').locator('.rok-tag')).toHaveText('proposed by the agent: drop');
        review.undoLate = true;
        await drow(page, 'T0421').locator('button.rvw-undo').click();
        await expect(drow(page, 'T0421').locator('.rvw-note')).toContainText('Undo is no longer possible');
        await expect(drow(page, 'T0421').locator('button.rvw-undo')).toHaveCount(0);
    });

    test('a person decides: every proposal counts among the decisions, in All too (K6.2)', async ({ page }) => {
        await setup(page, fakeReview(marked(), { decides: 'person', decided: [] }));
        await expect(heading(page)).toHaveText('Awaiting action · 3');
        await expect(ov(page).locator('.research-overview__waiting-filters [data-filter="all"]')).toContainText('3');
        const decide = ov(page).locator('.research-overview__waiting-filters [data-filter="decide"]');
        await expect(decide).toContainText('2');
        await decide.click();
        await expect(row(page, 'T0412')).toBeVisible();
        await expect(row(page, 'T0414')).toBeVisible();
        await expect(band(page, 'reviewDecided')).toHaveCount(0);
    });

    test('an older research: nothing of it, even if its answers carried the fields (K6.8)', async ({ page }) => {
        await setup(page, fakeReview(marked(), { decides: 'agent', decided: decided() }), REVIEW_FEATURES);
        await expect(heading(page)).toHaveText('Awaiting action · 3');
        await expect(band(page, 'reviewDecided')).toHaveCount(0);
        await open(page, 'review');
        await expect(row(page, 'T0412').locator('.rvw-unsure')).toHaveCount(0);
        await expect(row(page, 'T0414').locator('.rvw-note')).toHaveText('No proposal – reconsider with the agent or decide now.');
    });

    test('the undo of "All as proposed" and of the last task: the rows are back (1223 C1)', async ({ page }) => {
        const review = fakeReview([marked()[0]!]);
        await setup(page, review, REVIEW_FEATURES);
        await open(page, 'review');
        await ov(page).locator('button.rvw-all').click();
        await ov(page).locator('button.rvw-all-yes').click();
        await expect(band(page, 'review')).toHaveCount(0);
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await open(page, 'review');
        await expect(row(page, 'T0412')).toHaveCount(1);
        await row(page, 'T0412').locator('button[data-do="drop"]').click();
        await expect(row(page, 'T0412')).toHaveCount(0);
        await toast(page).getByRole('button', { name: 'Undo' }).click();
        await expect(row(page, 'T0412')).toHaveCount(1);
        // The research's next word with the same print changes nothing.
        await poll(page);
        await expect(row(page, 'T0412')).toHaveCount(1);
        bumpReview(review);
    });
});

test.describe('the choice and the look', () => {
    const CHOICE = {
        'en-US': 'Who decides hypotheses and tasks to reconsider', 'cs-CZ': 'Kdo rozhoduje hypotézy a úkoly k přehodnocení',
        'de-DE': 'Wer über Hypothesen und Aufgaben zur Überprüfung entscheidet', 'pl-PL': 'Kto rozstrzyga hipotezy i zadania do ponownej oceny',
    } as const;
    for (const [locale, title] of Object.entries(CHOICE)) {
        test.describe(locale, () => {
            test.use({ locale });
            test('nothing overflows at 1440, 1024 and 390; the choice names the tasks', async ({ page }) => {
                await setup(page, fakeReview(marked(), { decides: 'agent', decided: decided() }));
                await open(page, 'reviewDecided');
                for (const theme of ['light', 'dark'] as const) {
                    await page.emulateMedia({ colorScheme: theme });
                    for (const width of [1440, 1024, 390]) {
                        await page.setViewportSize({ width, height: 900 });
                        await expect(drow(page, 'T0420')).toBeVisible();
                        const wide = await ov(page).evaluate(host => [...host.querySelectorAll<HTMLElement>('.rvw-ditem, .rvw-ditem *, .rvw-head, .rvw-list')]
                            .filter(e => e.getBoundingClientRect().right > host.getBoundingClientRect().right + 1 || (e.clientWidth > 0 && getComputedStyle(e).display !== 'inline' && e.scrollWidth > e.clientWidth + 1))
                            .map(e => e.className));
                        expect(wide).toEqual([]);
                        const shots = process.env.STROM_SHOTS;
                        if (shots && locale === 'de-DE') {
                            await band(page, 'reviewDecided').evaluate(e => e.scrollIntoView({ block: 'start' }));
                            await page.screenshot({ path: `${shots}/decided-de-${width}-${theme}.png` });
                        }
                    }
                }
                await page.unrouteAll({ behavior: 'ignoreErrors' });
                await fakeBridge(page, { features: [...REVIEW_AGENT_FEATURES, 'hypotheses.decide'], hypotheses: { decide: 'agent', writes: [] }, links: ['send', 'open', 'live', 'app', 'setup', 'hypotheses'], review: fakeReview() });
                await poll(page);
                await page.evaluate(() => window.Strom.UI.closeResearchOverview());
                await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
                const field = page.locator('#research-tree-settings-modal .research-hypos');
                await expect(field.locator('legend')).toHaveText(title);
                for (const width of [1440, 390]) {
                    await page.setViewportSize({ width, height: 900 });
                    expect(await field.evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
                    const shots = process.env.STROM_SHOTS;
                    if (shots && locale === 'de-DE') {
                        await field.scrollIntoViewIfNeeded();
                        await page.screenshot({ path: `${shots}/volba-de-${width}.png` });
                    }
                }
            });
        });
    }
});
