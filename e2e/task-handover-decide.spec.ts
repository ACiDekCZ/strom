import { readFileSync } from 'node:fs';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { fakeBridge, links, openResearch, poll, UUID, type FakeBridge } from './research-bridge.js';
import { handoverFake } from '../src/__tests__/helpers/handover-fake';

/**
 * "Who decides results of handed-over tasks" (spec 201 §2.11) in "Research at the tree": the person at once, the agent
 * only confirmed in the research's terminal; the choice stays as the research says it.
 */

type Rec = Record<string, unknown>;
const samples = (): Rec => JSON.parse(readFileSync(new URL('../src/__tests__/fixtures/task-handover.json', import.meta.url), 'utf8'));
const FEATURES = ['status.parts', 'task.handover', 'task.handover.review', 'task.handover.decide'];

async function setup(page: Page, decide: Rec = { own: 'human', other: 'human' }, features = FEATURES): Promise<FakeBridge> {
    const handover = handoverFake(samples(), { tree: UUID });
    handover.status = { handed: [], jobs: [], decide };
    const b = await fakeBridge(page, { features, links: ['send', 'open', 'live', 'app', 'setup', 'handover'], handover });
    await openResearch(page);
    await poll(page);
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(page.locator('#research-tree-settings-modal')).toBeVisible();
    return b;
}

const group = (page: Page): Locator => page.locator('#research-handover-decide');
const choice = (page: Page, source: string, v: string): Locator => page.locator(`#research-handover-${source}-${v}`);
const option = (page: Page, source: string, v: string): Locator => group(page).locator('label').filter({ has: choice(page, source, v) });
const sent = (b: FakeBridge): unknown[] => b.handover!.asked.filter(a => a.route === 'POST handover/decide').map(a => a.body);

test.describe('Who decides results of handed-over tasks', () => {
    test('the AI only after the terminal: the choice stays until the research says it', async ({ page }) => {
        const b = await setup(page);
        await expect(group(page).locator('legend')).toHaveText('Who decides results of handed-over tasks');
        for (const s of ['own', 'other']) await expect(choice(page, s, 'human')).toBeChecked();
        await expect(group(page)).toContainText('is not recommended');
        await expect(option(page, 'own', 'agent').locator('.research-ai-badge')).toHaveCount(1);
        await option(page, 'own', 'agent').click();
        const note = page.locator('#research-handover-own-note');
        await expect(note).toContainText('The research confirms this choice in its terminal.');
        await expect(choice(page, 'own', 'human')).toBeChecked();
        await expect(page.locator('#research-handover-other-note')).toHaveCount(0);
        const confirm = page.locator('#research-handover-own-link');
        await expect(confirm.locator('.research-open-mark')).toHaveCount(1);
        await confirm.click();
        expect(await links(page)).toContain(`strom-research://handover?tree=${UUID}&decide=agent&source=own`);
        expect(sent(b)).toEqual([{ source: 'own', decide: 'agent' }]);
        await poll(page);
        await expect(choice(page, 'own', 'human')).toBeChecked();
        // Confirmed in the terminal: the next status says it.
        b.handover!.status = { ...b.handover!.status, decide: { own: 'agent', other: 'human' } };
        await poll(page);
        await expect(choice(page, 'own', 'agent')).toBeChecked();
        await expect(note).toHaveCount(0);
        await expect(choice(page, 'other', 'human')).toBeChecked();
    });

    test('decide.app: the AI is switched on here after its question; Cancel leaves the person', async ({ page }) => {
        const b = await setup(page, undefined, [...FEATURES, 'decide.app']);
        b.handover!.decideApp = true;
        const ask = page.locator('#confirmation-modal');
        await option(page, 'own', 'agent').click();
        await expect(ask.locator('#confirm-title')).toHaveText('Let the AI decide results from one\'s own computer?');
        await expect(ask.locator('#confirm-message')).toContainText('uses the subscription or credit of the AI');
        await expect(ask.locator('.research-open-mark')).toHaveCount(0);
        await poll(page);
        await ask.locator('#confirm-cancel-btn').click();
        await expect(choice(page, 'own', 'human')).toBeChecked();
        expect(sent(b)).toEqual([]);
        await option(page, 'other', 'agent').click();
        await expect(ask.locator('#confirm-message')).toContainText('A person who may already be in the tree');
        await ask.locator('#confirm-ok-btn').click();
        await expect.poll(() => sent(b)).toEqual([{ source: 'other', decide: 'agent', confirmed: true }]);
        await expect(choice(page, 'other', 'agent')).toBeChecked();
        await expect(choice(page, 'own', 'human')).toBeChecked();
        await expect(page.locator('#research-handover-other-note')).toHaveCount(0);
        await poll(page);
        await expect(choice(page, 'other', 'agent')).toBeChecked();
        // Back to the person: no question.
        await option(page, 'other', 'human').click();
        await expect.poll(() => sent(b).at(-1)).toEqual({ source: 'other', decide: 'human' });
        await expect(ask).not.toHaveClass(/active/);
        expect(await links(page)).toEqual([]);
    });

    test('decide.app refused all the same goes by the terminal; busy or gone, the choice stays as it was', async ({ page }) => {
        const b = await setup(page, undefined, [...FEATURES, 'decide.app']);
        const link = `strom-research://handover?tree=${UUID}&decide=agent&source=own`;
        const agree = async (): Promise<void> => {
            await option(page, 'own', 'agent').click();
            await page.locator('#confirm-ok-btn').click();
        };
        b.handover!.replies['POST handover/decide'] = { status: 403, body: { error: 'x', code: 'handover.decide-link', link } };
        await agree();
        await expect(page.locator('#research-handover-own-link .research-open-mark')).toHaveCount(1);
        await expect(choice(page, 'own', 'human')).toBeChecked();
        await page.locator('#research-handover-own-link').click();
        expect(await links(page)).toContain(link);
        b.handover!.replies['POST handover/decide'] = { status: 503, body: { error: 'busy', code: 'research.busy' } };
        await agree();
        await expect(page.locator('#research-handover-own-retry')).toBeVisible();
        await expect(choice(page, 'own', 'human')).toBeChecked();
        // Tried again it is still the confirmed choice, without another question.
        delete b.handover!.replies['POST handover/decide'];
        b.handover!.decideApp = true;
        await page.locator('#research-handover-own-retry').click();
        await expect(choice(page, 'own', 'agent')).toBeChecked();
        expect(sent(b).at(-1)).toEqual({ source: 'own', decide: 'agent', confirmed: true });
        // The research ends under the question: nothing is taken for switched on.
        await option(page, 'other', 'agent').click();
        b.down = true;
        await page.locator('#confirm-ok-btn').click();
        await expect(choice(page, 'other', 'human')).toBeChecked();
    });

    test('the person at once; a link of another tree is not used', async ({ page }) => {
        const b = await setup(page, { own: 'agent', other: 'human' });
        await option(page, 'own', 'human').click();
        await expect.poll(() => sent(b)).toEqual([{ source: 'own', decide: 'human' }]);
        await expect(choice(page, 'own', 'human')).toBeChecked();
        await expect(page.locator('#research-handover-own-note')).toHaveCount(0);
        b.handover!.tree = '11111111-2222-4333-8444-555555555555';
        await option(page, 'other', 'agent').click();
        await page.locator('#research-handover-other-link').click();
        expect((await links(page)).filter(u => u.includes('handover'))).toEqual([`strom-research://handover?tree=${UUID}&decide=agent&source=other`]);
    });

    test('a refusal says so and is tried again; an older research has no such choice', async ({ page }) => {
        const b = await setup(page);
        b.handover!.replies['POST handover/decide'] = { status: 503, body: { error: 'busy', code: 'research.busy' } };
        await option(page, 'other', 'agent').click();
        await expect(page.locator('#research-handover-other-note')).toHaveAttribute('role', 'alert');
        delete b.handover!.replies['POST handover/decide'];
        await page.locator('#research-handover-other-retry').click();
        await expect(page.locator('#research-handover-other-link')).toBeVisible();
        b.features = FEATURES.filter(f => f !== 'task.handover.decide');
        await poll(page);
        await expect(group(page)).toHaveCount(0);
    });
});
