import { test, expect, Page, Locator } from '@playwright/test';
import { RUN_FEATURES, followRuns } from './live-runs-bridge';
import type { ManagedBridge } from './live-directions-bridge';

/**
 * The default agent, model and thoroughness in Research for this tree (spec 181 §1, K1.1–K1.4): with
 * `settings.agent` and the offer (`work.choices`, `run.choose`) the agent's row becomes a select (agents that
 * cannot run here disabled with why), Model and Thoroughness under it (none for an agent without one), "Only for
 * this tree" (on when the tree has its own value). Each change is written at once through the bridge, without a
 * mark: on its way locked, then lit and said; refused, the value back and the sentence under it. One agent of use:
 * its row stays text. The default that cannot run now stays chosen with its sentence. Without the bridge the rows
 * rest disabled. An older research: today's text only. Invented data only ("Kubíčkovi a Malí").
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
const FEATURES = [...RUN_FEATURES, 'run.choose', 'settings.agent'];

const settings = (page: Page) => page.locator('#research-tree-settings-modal');
const box = (page: Page) => settings(page).locator('dl.research-tree-agent');
const agentSel = (page: Page) => page.locator('#research-agent-select');
const modelSel = (page: Page) => page.locator('#research-model-select');
const effortSel = (page: Page) => page.locator('#research-effort-select');
const forTree = (page: Page) => page.locator('#research-agent-for-tree');
const rowDd = (page: Page, row: string) => box(page).locator(`dd[data-row="${row}"]`);
const agentWrites = (b: ManagedBridge) => b.writes.filter(w => w.path === 'settings/agent').map(w => w.body);

/** Follow the research with its offer (`choices` patched into the sample's). */
function follow(page: Page, o: { choices?: Record<string, unknown> | null; features?: string[]; size?: { width: number; height: number }; fastReconnect?: boolean } = {}): Promise<ManagedBridge> {
    const choices = o.choices === null ? undefined : { ...structuredClone(OFFER), ...(o.choices ?? {}) };
    return followRuns(page, {
        features: o.features ?? FEATURES,
        work: { gate: null, minutes: 0, confirm: 'ask', ...(choices ? { choices } : {}) },
        ...(o.size ? { size: o.size } : {}),
        ...(o.fastReconnect ? { fastReconnect: true } : {}),
    });
}

async function open(page: Page): Promise<void> {
    await page.evaluate(() => window.Strom.UI.showResearchTreeSettings(window.Strom.TreeManager.getActiveTreeId()!));
    await expect(box(page)).toBeVisible();
}

const optionTexts = (sel: Locator) => sel.locator('option').evaluateAll(os => os.map(o => `${(o as HTMLOptionElement).textContent}${(o as HTMLOptionElement).disabled ? ' [off]' : ''}`));

test.describe('Research for this tree: the default agent, model and thoroughness (spec 181 §1)', () => {
    test('an older research (no settings.agent): today\'s text, no select, nothing written', async ({ page }) => {
        const b = await follow(page, { features: [...RUN_FEATURES, 'run.choose'] });
        await open(page);
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Agents at once, at most']);
        await expect(box(page).locator('select')).toHaveCount(0);
        await expect(rowDd(page, 'agent')).toHaveClass('install-ready-agent');
        await expect(forTree(page)).toHaveCount(0);
        expect(agentWrites(b)).toEqual([]);
    });

    test('two and more agents: a select each, those that cannot run disabled with why, the switch off; no mark', async ({ page }) => {
        await follow(page);
        await open(page);
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Model', 'Thoroughness', 'Agents at once, at most']);
        expect(await optionTexts(agentSel(page))).toEqual(['Claude Code', 'Codex – limit reached [off]', 'OpenCode', 'Grok Build – not on this computer [off]']);
        await expect(agentSel(page)).toHaveValue('claude');
        expect(await optionTexts(modelSel(page))).toEqual(['Opus (now Opus 5.5)', 'Sonnet', 'as the agent is set']);
        await expect(modelSel(page)).toHaveValue('opus');
        await expect(modelSel(page)).toHaveAttribute('title', 'Opus (now Opus 5.5)');
        expect(await optionTexts(effortSel(page))).toEqual(['quick', 'standard', 'higher', 'highest']);
        await expect(effortSel(page)).toHaveValue('medium');
        await expect(box(page).locator('dt[data-row="model"] label')).toHaveAttribute('for', 'research-model-select');
        await expect(forTree(page)).not.toBeChecked();
        await expect(forTree(page)).toHaveAttribute('role', 'switch');
        await expect(rowDd(page, 'scope').locator('.settings-name')).toHaveText('Only for this tree');
        await expect(rowDd(page, 'scope').locator('.settings-desc')).toHaveText('Applies to all trees on this computer and to the next runs from the app and the terminal. Runs already working finish unchanged.');
        await expect(box(page).locator('.research-open-mark, .research-ai-badge')).toHaveCount(0);
        // The order: Agent, Model, Thoroughness, the switch, the most agents last.
        const rows = await box(page).evaluate(dl => [...dl.children].map(c => (c as HTMLElement).dataset.row ?? c.tagName));
        expect(rows).toEqual(['DT', 'agent', 'model', 'model', 'effort', 'effort', 'scope', 'runs', 'runs']);
    });

    test('a write: shown at once and locked, then lit and said; a new agent brings its model and no thoroughness; the switch sends all three', async ({ page }) => {
        const b = await follow(page);
        await open(page);
        // Held answers: the write on its way is seen.
        let release: () => void = () => {};
        const held = new Promise<void>(r => { release = r; });
        const write = /\/settings\/agent(\?|$)/;
        await page.route(write, async (route) => { await held; await route.fallback(); });
        await modelSel(page).focus();
        await modelSel(page).selectOption('sonnet');
        await expect(modelSel(page)).toHaveValue('sonnet');
        await expect(modelSel(page)).toHaveAttribute('data-pend', '1');
        await expect(rowDd(page, 'model').locator('.pend-st')).toHaveText('Saving…');
        await expect(agentSel(page)).toHaveAttribute('aria-disabled', 'true');
        await expect(forTree(page)).toHaveAttribute('aria-disabled', 'true');
        release();
        await expect.poll(() => agentWrites(b)).toEqual([{ agent: 'claude', model: 'sonnet', for: 'all' }]);
        await expect(modelSel(page)).not.toHaveAttribute('data-pend', '1');
        await expect(rowDd(page, 'model')).toHaveClass(/is-changed/);
        await expect(settings(page).locator('.browser-live')).toHaveText('Saved: Model Sonnet');
        await expect(modelSel(page)).toBeFocused();
        await expect(modelSel(page)).toHaveValue('sonnet');
        await expect(rowDd(page, 'model')).not.toHaveClass(/is-changed/, { timeout: 6000 });
        await page.unroute(write);

        await agentSel(page).selectOption('opencode');
        await expect.poll(() => agentWrites(b).at(-1)).toEqual({ agent: 'opencode', for: 'all' });
        await expect(rowDd(page, 'agent')).toHaveClass(/is-changed/);
        await expect(settings(page).locator('.browser-live')).toHaveText('Saved: Agent OpenCode');
        expect(await optionTexts(modelSel(page))).toEqual(['as the agent is set', 'qwen3-coder']);
        await expect(effortSel(page)).toHaveCount(0);
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Model', 'Agents at once, at most']);

        await forTree(page).check();
        await expect.poll(() => agentWrites(b).at(-1)).toEqual({ agent: 'opencode', model: '', effort: '', for: 'tree' });
        await expect(forTree(page)).toBeChecked();
        await expect(rowDd(page, 'scope').locator('.settings-desc')).toHaveText('Applies only to this tree; other trees keep their default. Runs already working finish unchanged.');
        // The status says it too: nothing goes back.
        await page.waitForTimeout(1500);
        await expect(agentSel(page)).toHaveValue('opencode');
        await expect(forTree(page)).toBeChecked();
    });

    test('the tree\'s own value: the switch on before anything, each write for the tree', async ({ page }) => {
        const b = await follow(page, { choices: { own: { agent: false, model: true, effort: false } } });
        await open(page);
        await expect(forTree(page)).toBeChecked();
        await effortSel(page).selectOption('high');
        await expect.poll(() => agentWrites(b)).toEqual([{ agent: 'claude', effort: 'high', for: 'tree' }]);
        await expect(settings(page).locator('.browser-live')).toHaveText('Saved: Thoroughness higher');
        await forTree(page).uncheck();
        await expect.poll(() => agentWrites(b).at(-1)).toEqual({ agent: 'claude', model: 'opus', effort: 'high', for: 'all' });
        await expect(forTree(page)).not.toBeChecked();
    });

    test('one agent of use: its row stays text, Model and Thoroughness are selects', async ({ page }) => {
        await follow(page, { choices: { agents: [OFFER.agents[0], OFFER.agents[3]] } });
        await open(page);
        await expect(agentSel(page)).toHaveCount(0);
        await expect(rowDd(page, 'agent')).toHaveClass('install-ready-agent');
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Model', 'Thoroughness', 'Agents at once, at most']);
        await expect(modelSel(page)).toHaveValue('opus');
        await expect(effortSel(page)).toHaveValue('medium');
    });

    test('an agent without thoroughness: no Thoroughness row', async ({ page }) => {
        await follow(page, { choices: { default: { agent: 'opencode', model: '', effort: '' } } });
        await open(page);
        await expect(agentSel(page)).toHaveValue('opencode');
        await expect(modelSel(page)).toHaveValue('');
        await expect(effortSel(page)).toHaveCount(0);
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Model', 'Agents at once, at most']);
    });

    test('the default that cannot run now stays chosen with its sentence; another agent can be chosen', async ({ page }) => {
        const b = await follow(page, { choices: { default: { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' } } });
        await open(page);
        await expect(agentSel(page)).toHaveValue('codex');
        await expect(agentSel(page)).toHaveAttribute('title', 'Codex – limit reached');
        await expect(rowDd(page, 'agent').locator('.research-tree-choice__note'))
            .toHaveText('The default Codex is not available now: limit reached. Runs from the app offer another agent.');
        expect(await optionTexts(agentSel(page))).toEqual(['Claude Code', 'Codex – limit reached', 'OpenCode', 'Grok Build – not on this computer [off]']);
        await agentSel(page).selectOption('claude');
        await expect.poll(() => agentWrites(b)).toEqual([{ agent: 'claude', for: 'all' }]);
        await expect(rowDd(page, 'agent').locator('.research-tree-choice__note')).toHaveCount(0);
        await expect(modelSel(page)).toHaveValue('opus');
    });

    test('refused: 409 ready says why and the value goes back; 503 busy with Try again; no toast', async ({ page }) => {
        const b = await follow(page);
        await open(page);
        b.replies.push({ status: 409, body: { error: 'settings.agent.ready', why: 'auth' } });
        await agentSel(page).selectOption('opencode');
        const msg = rowDd(page, 'agent').locator('.busy-msg.is-err');
        await expect(msg).toHaveText('OpenCode cannot be chosen now: sign-in expired.');
        await expect(msg).toHaveAttribute('role', 'alert');
        await expect(agentSel(page)).toHaveValue('claude');
        await expect(effortSel(page)).toHaveValue('medium');
        await expect(page.locator('.toast', { hasText: 'cannot be chosen' })).toHaveCount(0);

        b.replies.push({ status: 503, body: { error: 'research.busy' }, headers: { 'retry-after': '1' } });
        await modelSel(page).selectOption('sonnet');
        const busy = rowDd(page, 'model').locator('.busy-msg.is-err');
        await expect(busy.locator('.busy-msg__text')).toHaveText('The research is busy. It will work again shortly.');
        await expect(modelSel(page)).toHaveValue('opus');
        await expect(msg).toHaveCount(0);
        await busy.getByRole('button', { name: 'Try again' }).click();
        await expect.poll(() => agentWrites(b)).toEqual([
            { agent: 'opencode', for: 'all' }, { agent: 'claude', model: 'sonnet', for: 'all' }, { agent: 'claude', model: 'sonnet', for: 'all' },
        ]);
        await expect(modelSel(page)).toHaveValue('sonnet');
        await expect(rowDd(page, 'model').locator('.busy-msg')).toHaveCount(0);
    });

    test('the research not running: the rows rest disabled with their last values', async ({ page }) => {
        const b = await follow(page, { fastReconnect: true });
        // As the dialog's other rows: the state when it opens (a status said redraws; a bridge gone says none).
        b.down = true;
        await page.evaluate(() => window.Strom.UI.pollResearchBridge());
        await open(page);
        await expect(agentSel(page)).toBeDisabled();
        await expect(modelSel(page)).toBeDisabled();
        await expect(effortSel(page)).toBeDisabled();
        await expect(forTree(page)).toBeDisabled();
        await expect(agentSel(page)).toHaveValue('claude');
        await expect(modelSel(page)).toHaveValue('opus');
    });

    test('de at 390: German labels, the long texts wrap, nothing overflows', async ({ page }) => {
        await follow(page, { size: { width: 390, height: 844 }, choices: {
            default: { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' },
            agents: [OFFER.agents[0], { ...OFFER.agents[1], models: [{ id: 'gpt-6-astra-preview-2026-12-01-extended-context', name: 'gpt-6-astra-preview-2026-12-01-extended-context' }],
                default: { model: 'gpt-6-astra-preview-2026-12-01-extended-context', effort: 'medium' } }, OFFER.agents[2], OFFER.agents[3]],
        } });
        await page.evaluate(() => window.Strom.UI.setLanguage('de' as never));
        await open(page);
        await expect(box(page).locator('dt')).toHaveText(['Agent', 'Modell', 'Gründlichkeit', 'Agenten gleichzeitig höchstens']);
        await expect(rowDd(page, 'scope').locator('.settings-name')).toHaveText('Nur für diesen Stammbaum');
        await expect(rowDd(page, 'agent').locator('.research-tree-choice__note')).toContainText('Der Standard Codex geht gerade nicht');
        const spills = await settings(page).evaluate((m) => [...m.querySelectorAll<HTMLElement>('dl.research-tree-agent, dl.research-tree-agent *')]
            .filter(n => n.tagName !== 'OPTION' && n.tagName !== 'SELECT' && n.scrollWidth > n.clientWidth + 1 && n.clientWidth > 0)
            .map(n => `${n.className} ${n.scrollWidth}/${n.clientWidth}`));
        expect(spills).toEqual([]);
        // Each select within the box, full width under its label.
        const fit = await box(page).evaluate(dl => {
            const r = dl.getBoundingClientRect();
            return [...dl.querySelectorAll('select')].map(s => { const b = s.getBoundingClientRect(); return b.left >= r.left - 0.5 && b.right <= r.right + 0.5; });
        });
        expect(fit).toEqual([true, true, true]);
        const label = await box(page).locator('dt[data-row="model"]').boundingBox();
        const field = await modelSel(page).boundingBox();
        expect(field!.y).toBeGreaterThan(label!.y + label!.height - 1);
    });
    test('the real bridge\'s efforts (medium, high, xhigh, low, \'\'): up the scale, "as the agent is set" last (N1 of 11 Dec)', async ({ page }) => {
        const agents = structuredClone(OFFER.agents);
        agents[0].efforts = ['medium', 'high', 'xhigh', 'low', ''];
        agents[0].default = { model: '', effort: '' };
        await follow(page, { choices: { agents, default: { agent: 'claude', model: '', effort: '' } } });
        await open(page);
        expect(await optionTexts(effortSel(page))).toEqual(['quick', 'standard', 'higher', 'highest', 'as the agent is set']);
        await expect(effortSel(page)).toHaveValue('');
    });
});
