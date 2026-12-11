import { test, expect, Page } from '@playwright/test';
import { RUN_FEATURES, followRuns } from './live-runs-bridge';
import { directionRow, launchedLinks, openOverview, type ManagedBridge } from './live-directions-bridge';

/**
 * The agent, model and thoroughness of one run (spec 181 §2, K2.1, K2.2, K1.3, K2.4): with the research's offer
 * (`work.choices`, `run.choose`) the dialog of a run's start has the block "Agent" on top – what the run works
 * with and "Change"; unfolded the panel of three selects; a change is "one-off" with "Default" and goes into the
 * link `work` (only what differs from the default). The default that cannot run (D3), the agent chosen that
 * stops while the dialog is open, no agent; a direction's run without its own agent segment and without keeping
 * the agent. An older research: today's dialog. Invented data only ("Kubíčkovi a Malí").
 */

const OFFER = {
    agents: [
        { id: 'claude', name: 'Claude Code', ready: true,
            models: [{ id: 'opus', name: 'Opus', nowName: 'Opus 5.5' }, { id: 'sonnet', name: 'Sonnet' }, { id: '', name: '' }],
            efforts: ['low', 'medium', 'high', 'xhigh'], default: { model: 'opus', effort: 'medium' } },
        { id: 'codex', name: 'Codex', ready: false, why: 'limit',
            models: [{ id: 'gpt-6-astra', name: 'gpt-6-astra' }, { id: '', name: '' }], efforts: ['low', 'medium', 'high'],
            default: { model: 'gpt-6-astra', effort: 'medium' } },
        { id: 'opencode', name: 'OpenCode', ready: true, models: [{ id: '', name: '' }, { id: 'qwen3-coder', name: 'qwen3-coder' }], efforts: [],
            default: { model: '', effort: '' } },
        { id: 'grok', name: 'Grok Build', ready: false, why: 'missing', models: [], efforts: [], default: { model: '', effort: '' } },
    ],
    default: { agent: 'claude', model: 'opus', effort: 'medium' },
    own: { agent: false, model: false, effort: false },
};
const FEATURES = [...RUN_FEATURES, 'run.tasks', 'run.choose'];
/** No general run at work (the queue's dialog is offered), G0001's own run as in the sample. */
const RUNS_LINE_ONLY: Record<string, unknown>[] = [
    { id: 'run-1a07', research: 'G0001', agent: 'claude', agentName: 'Claude', since: new Date(Date.now() - 600_000).toISOString(), state: 'between',
        session: 'N0142', task: 'T0390', lastStep: 'Hledá oddací záznam', sessions: 1 },
];
const WORKING_LINE_ONLY: Record<string, unknown>[] = [
    { who: 'claude', since: new Date(Date.now() - 120_000).toISOString(), task: 'oddací záznam', person: 'P0001', research: 'G0001', session: 'N0142', run: 'run-1a07' },
];

const modal = (page: Page) => page.locator('#queue-work-modal');
const dialog = (page: Page) => page.locator('#queue-work-modal [role="dialog"]');
const withBox = (page: Page) => dialog(page).locator('.queue-work__with');
const open = (page: Page) => dialog(page).locator('#queue-work-open');
const sel = (page: Page, field: string) => withBox(page).locator(`select[data-field="${field}"]`);
const optionTexts = (page: Page, field: string) => sel(page, field).locator('option').evaluateAll(os =>
    os.map(o => `${(o as HTMLOptionElement).textContent}${(o as HTMLOptionElement).disabled ? ' [off]' : ''}`));

function follow(page: Page, o: { choices?: Record<string, unknown> | null; features?: string[]; size?: { width: number; height: number }; fastReconnect?: boolean } = {}): Promise<ManagedBridge> {
    const choices = o.choices === null ? undefined : { ...structuredClone(OFFER), ...(o.choices ?? {}) };
    return followRuns(page, {
        features: o.features ?? FEATURES, runs: RUNS_LINE_ONLY, working: WORKING_LINE_ONLY,
        work: { gate: 'Plan 80 %', minutes: 0, confirm: 'ask', ...(choices ? { choices } : {}) },
        ...(o.size ? { size: o.size } : {}),
        ...(o.fastReconnect ? { fastReconnect: true } : {}),
    });
}

/** The queue's dialog as the Research menu opens it (also where the overview offers none: a narrow window). */
async function openQueueDialog(page: Page): Promise<void> {
    await expect.poll(() => page.evaluate(() => !!window.Strom.UI.queueWorkMenuState()?.state.work)).toBe(true);
    await page.evaluate(() => {
        const at = window.Strom.UI.queueWorkMenuState()!;
        window.Strom.UI.showQueueWorkDialog(at.state, null);
    });
    await expect(dialog(page)).toBeVisible();
}

async function openLineDialog(page: Page, id: string): Promise<void> {
    await openOverview(page);
    const row = directionRow(page, id);
    await row.locator('.research-direction__head').click();
    await expect(row.locator('.research-direction__detail')).toBeVisible();
    await row.locator('.research-direction__run [data-do="run"]').click();
    await expect(dialog(page)).toBeVisible();
}

test.describe('the run\'s own agent, model and thoroughness (spec 181 §2)', () => {
    test('an older research (no run.choose): today\'s dialog, no block; a direction keeps its agent segment', async ({ page }) => {
        await follow(page, { features: FEATURES.filter(f => f !== 'run.choose') });
        await openQueueDialog(page);
        await expect(withBox(page)).toHaveCount(0);
        await expect(dialog(page).locator('.queue-work__agent')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await openLineDialog(page, 'G0002');
        await expect(withBox(page)).toHaveCount(0);
        await expect(dialog(page).locator('.queue-work__agent [role="radio"]')).toHaveText(['Claude (default)', 'Codex']);
        await expect(dialog(page).locator('.queue-work__agent-kept')).toHaveCount(1);
    });

    test('the default collapsed: its line with (default), Change; the link as before', async ({ page }) => {
        await follow(page);
        await openQueueDialog(page);
        const w = withBox(page);
        await expect(w.locator('.queue-work__agent-label')).toHaveText('Agent');
        await expect(w.locator('.queue-work__with-val')).toHaveText('Claude Code · Opus (now Opus 5.5) · standard (default)');
        await expect(w.locator('.read-who-tag, [data-act="with-reset"], .queue-work__with-once, #queue-work-refine')).toHaveCount(0);
        const toggle = w.locator('[data-act="with-open"]');
        await expect(toggle).toHaveText(/^Change/);
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
        // No mark on the block; the start keeps AI + terminal.
        await expect(w.locator('.research-ai-badge, .research-open-mark')).toHaveCount(0);
        await expect(open(page).locator('.research-ai-badge')).toHaveCount(1);
        await open(page).click();
        await expect(modal(page)).toHaveCount(0);
        expect(await launchedLinks(page)).toEqual([expect.stringMatching(/^strom-research:\/\/work\?tree=[0-9a-f-]+&do=loop$/)]);
        expect(await page.evaluate(() => Object.keys(localStorage).filter(k => /choice|run-with|line-run-agent/.test(k)))).toEqual([]);
    });

    test('Change: the panel; another agent brings its own model and thoroughness; one-off, Default; the link only what differs', async ({ page }) => {
        await follow(page);
        await openQueueDialog(page);
        const w = withBox(page);
        await w.locator('[data-act="with-open"]').click();
        await expect(w.locator('[data-act="with-open"]')).toHaveAttribute('aria-expanded', 'true');
        await expect(w.locator('[data-act="with-open"]')).toBeFocused();
        await expect(w.locator('.read-refine-cols span')).toHaveText(['Agent', 'Model', 'Thoroughness']);
        expect(await optionTexts(page, 'agent')).toEqual(['Claude Code (default)', 'Codex – limit reached [off]', 'OpenCode', 'Grok Build – not on this computer [off]']);
        expect(await optionTexts(page, 'model')).toEqual(['Opus (now Opus 5.5) (default)', 'Sonnet', 'as the agent is set']);
        expect(await optionTexts(page, 'effort')).toEqual(['quick', 'standard (default)', 'higher', 'highest']);
        await expect(w.locator('.read-refine-foot-line')).toHaveText('For this run only; the default stays.');
        // OpenCode: its own model, no thoroughness (K1.3); the focus stays on the select drawn anew.
        await sel(page, 'agent').focus();
        await sel(page, 'agent').selectOption('opencode');
        await expect(sel(page, 'agent')).toBeFocused();
        await expect(w.locator('.queue-work__with-val')).toHaveText('OpenCode · as the agent is set');
        await expect(sel(page, 'model')).toHaveValue('');
        await expect(sel(page, 'effort')).toHaveCount(0);
        await expect(w.locator('.read-refine-noeffort')).toHaveText('no choice of thoroughness');
        await expect(w.locator('.read-who-tag')).toHaveText('one-off');
        await expect(w.locator('.read-who-tag')).toHaveAttribute('title', 'Started differently from the default (Claude Code · Opus (now Opus 5.5) · standard).');
        // Default: the default back, the focus on Change.
        await w.locator('[data-act="with-reset"]').click();
        await expect(w.locator('.queue-work__with-val')).toHaveText('Claude Code · Opus (now Opus 5.5) · standard (default)');
        await expect(w.locator('.read-who-tag, [data-act="with-reset"]')).toHaveCount(0);
        await expect(w.locator('[data-act="with-open"]')).toBeFocused();
        // Sonnet only: model= alone; folded, the once line under it.
        await sel(page, 'model').selectOption('sonnet');
        await w.locator('[data-act="with-open"]').click();
        await expect(w.locator('#queue-work-refine')).toHaveCount(0);
        await expect(w.locator('.queue-work__with-once')).toHaveText('For this run only; the default stays.');
        await dialog(page).getByRole('spinbutton', { name: 'Number of tasks' }).fill('3');
        await open(page).click();
        await expect(modal(page)).toHaveCount(0);
        expect(await launchedLinks(page)).toEqual([expect.stringMatching(/^strom-research:\/\/work\?tree=[0-9a-f-]+&do=tasks&n=3&model=sonnet$/)]);
        // Never kept: the next opening has the default again.
        await openQueueDialog(page);
        await expect(withBox(page).locator('.queue-work__with-val')).toHaveText('Claude Code · Opus (now Opus 5.5) · standard (default)');
    });

    test('a direction: the block instead of its agent segment, the link with research= and agent=, nothing kept for the direction', async ({ page }) => {
        await follow(page);
        await openLineDialog(page, 'G0002');
        await expect(dialog(page).locator('.queue-work__agent, .queue-work__agent-kept')).toHaveCount(0);
        const w = withBox(page);
        await w.locator('[data-act="with-open"]').click();
        await sel(page, 'agent').selectOption('opencode');
        await sel(page, 'model').selectOption('qwen3-coder');
        await open(page).click();
        await expect.poll(() => launchedLinks(page)).toEqual([
            expect.stringMatching(/^strom-research:\/\/work\?tree=[^&]+&do=loop&research=G0002&agent=opencode&model=qwen3-coder&effort=$/),
        ]);
        expect(await page.evaluate(() => localStorage.getItem('strom-line-run-agent'))).toBeNull();
    });

    test('the default cannot run now (D3): the first that can, its sentence, one-off without Default', async ({ page }) => {
        await follow(page, { choices: { default: { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' } } });
        await openQueueDialog(page);
        const w = withBox(page);
        await expect(w.locator('.queue-work__with-val')).toHaveText('Claude Code · Opus (now Opus 5.5) · standard');
        await expect(w.locator('.queue-work__with-held')).toHaveText('The default Codex is not available now: limit reached. Claude Code is selected.');
        await expect(w.locator('.read-who-tag')).toHaveText('one-off');
        await expect(w.locator('[data-act="with-reset"]')).toHaveCount(0);
        await expect(open(page)).toBeEnabled();
        await open(page).click();
        await expect.poll(() => launchedLinks(page)).toEqual([expect.stringMatching(/&do=loop&agent=claude&model=opus$/)]);
    });

    test('no agent can run: the footer says so, the start held', async ({ page }) => {
        await follow(page, { choices: { agents: OFFER.agents.map(a => ({ ...a, ready: false, why: a.why ?? 'auth' })) } });
        await openQueueDialog(page);
        await expect(dialog(page).locator('.queue-work__confirm')).toHaveText('No agent is available now; the run cannot start.');
        await expect(dialog(page).locator('.queue-work__confirm')).toHaveClass(/is-held/);
        await expect(open(page)).toBeDisabled();
    });

    test('the agent chosen stops while the dialog is open: its sentence, the start held until another is chosen', async ({ page }) => {
        const b = await follow(page, { fastReconnect: true });
        await openQueueDialog(page);
        const w = withBox(page);
        await w.locator('[data-act="with-open"]').click();
        await sel(page, 'agent').selectOption('opencode');
        await w.locator('[data-act="with-open"]').click();
        const c = b.work!.choices as typeof OFFER;
        b.work!.choices = { ...c, agents: c.agents.map(a => a.id === 'opencode' ? { ...a, ready: false, why: 'auth' } : a) };
        await expect(w.locator('.queue-work__with-held')).toHaveText('OpenCode is not available now: sign-in expired. Another agent can be picked.', { timeout: 10000 });
        await expect(w.locator('.queue-work__with-val')).toHaveText('OpenCode · as the agent is set');
        await expect(open(page)).toBeDisabled();
        await w.locator('[data-act="with-open"]').click();
        await sel(page, 'agent').selectOption('claude');
        await expect(w.locator('.queue-work__with-held')).toHaveCount(0);
        await expect(open(page)).toBeEnabled();
    });

    test('de at 390 (a narrow window): the fields of 44 px under each other, nothing overflows; dark too', async ({ page }) => {
        await follow(page, { size: { width: 390, height: 844 } });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await openQueueDialog(page);
        const w = withBox(page);
        await w.locator('[data-act="with-open"]').click();
        await sel(page, 'effort').selectOption('high');
        await expect(w.locator('.queue-work__with-val')).toHaveText('Claude Code · Opus (jetzt Opus 5.5) · höher');
        await expect(w.locator('.read-who-tag')).toHaveText('einmalig');
        await expect(w.locator('[data-act="with-reset"]')).toHaveText('Standard');
        await expect(w.locator('.read-refine-cols')).toBeHidden();
        const fields = await w.locator('.read-refine-field').evaluateAll(fs => fs.map(f => { const r = f.getBoundingClientRect(); return [Math.round(r.height), Math.round(r.width)]; }));
        expect(fields.map(f => f[0])).toEqual([44, 44, 44]);
        expect(new Set(fields.map(f => f[1])).size).toBe(1);
        for (const theme of ['light', 'dark'] as const) {
            await page.evaluate((t) => window.Strom.UI.setTheme(t as never), theme);
            const spills = await dialog(page).evaluate((m) => [m, ...m.querySelectorAll<HTMLElement>('*')]
                .filter(n => n.tagName !== 'OPTION' && n.tagName !== 'SELECT' && n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0
                    && getComputedStyle(n).overflowY !== 'auto')
                .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));
            expect(spills, theme).toEqual([]);
        }
    });
});
