/**
 * spec 181 (U4): the agent, model and thoroughness of a run — the research's offer (`work.choices`, `run.choose`),
 * the default and a one-off choice, the link `work`'s parameters (only what differs), the default written
 * (`POST settings/agent`, `settings.agent`) and what a run says it works with (`runs[]`, `runsEnded[]`).
 */
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import {
    RUN_CHOOSE_FEATURE, SETTINGS_AGENT_FEATURE, agentDefaultBody, agentSettingsOf, runAgentChoosable, runChoiceChanged, runChoiceOffered,
    runChoiceParams, runChoiceWithAgent, runChoicesOf, runDefaultChoice, runReadyCount, sanitizeRunChoices,
} from '../run-choices.js';
import {
    RUN_LINES_FEATURE, WORK_LINK_FEATURE, researchSchemeUrl, sanitizeLiveStatus, sanitizeLiveWork, sanitizeRuns, sanitizeRunsEnded,
} from '../research-link.js';
import { postAgentDefault } from '../research-runs-write.js';
import { runEndedText, runOnceTitleText, runWithLabel } from '../research-runs-text.js';
import { liveRuns } from '../research-runs.js';
import { choiceLabel, choiceWhyText } from '../choice-text.js';
import { setLanguage, strings } from '../strings.js';
import { sortEfforts } from '../read-choices.js';

const OFFER = {
    agents: [
        { id: 'claude', name: 'Claude Code', ready: true,
            models: [{ id: 'opus', name: 'Opus', nowName: 'Opus 5.5' }, { id: 'sonnet', name: 'Sonnet' }, { id: '', name: '' }],
            efforts: ['low', 'medium', 'high', ''], default: { model: 'opus', effort: 'medium' } },
        { id: 'codex', name: 'Codex', ready: false, why: 'limit', resets: '2026-12-11T18:00:00Z',
            models: [{ id: 'gpt-6-astra', name: 'gpt-6-astra' }, { id: '', name: '' }], efforts: ['low', 'medium', 'high', ''],
            default: { model: 'gpt-6-astra', effort: 'medium' } },
        { id: 'opencode', name: 'OpenCode', ready: true, models: [{ id: '', name: '' }], efforts: [], default: { model: '', effort: '' } },
        { id: 'grok', name: 'Grok Build', ready: false, why: 'missing', models: [], efforts: [], default: { model: '', effort: '' } },
    ],
    default: { agent: 'claude', model: 'opus', effort: 'medium' },
    own: { agent: false, model: true, effort: false },
};

const TREE = '0f8fad5b-d9cb-469f-a165-70867728950e';

describe('spec 181: the offer of a run (work.choices)', () => {
    beforeEach(() => setLanguage('en'));

    it('checks the agents, the default and the tree\'s own values', () => {
        const c = sanitizeRunChoices(OFFER)!;
        expect(c.agents.map(a => [a.id, a.ready, a.why])).toEqual([
            ['claude', true, ''], ['codex', false, 'limit'], ['opencode', true, ''], ['grok', false, 'missing'],
        ]);
        expect(c.agents[0].models[0]).toEqual({ id: 'opus', name: 'Opus', nowName: 'Opus 5.5' });
        expect(c.default).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        expect(c.own).toEqual({ agent: false, model: true, effort: false });
    });

    it('untrusted: no agents, an unknown default agent, odd values', () => {
        expect(sanitizeRunChoices(null)).toBeNull();
        expect(sanitizeRunChoices({ agents: [] })).toBeNull();
        expect(sanitizeRunChoices({ agents: [{ id: 'Bad Id' }] })).toBeNull();
        // A default naming no agent of the offer: the first with its own default.
        const c = sanitizeRunChoices({ ...OFFER, default: { agent: 'nobody', model: 'x', effort: 'high' }, own: 'yes' })!;
        expect(c.default).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        expect(c.own).toEqual({ agent: false, model: false, effort: false });
        // A model or effort not valid: the agent's own default.
        expect(sanitizeRunChoices({ ...OFFER, default: { agent: 'claude', model: '<b>', effort: 7 } })!.default)
            .toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
    });

    it('only with run.choose: work.choices read, and runChoicesOf / agentSettingsOf by their feature', () => {
        const work = { gate: null, minutes: 45, choices: OFFER };
        expect(sanitizeLiveWork(work)!.choices).toBeUndefined();
        expect(sanitizeLiveWork(work, [RUN_CHOOSE_FEATURE])!.choices!.default.agent).toBe('claude');
        const status = sanitizeLiveStatus({ v: 1, tree: TREE, features: [WORK_LINK_FEATURE, RUN_CHOOSE_FEATURE], work })!;
        expect(runChoicesOf(status)?.agents).toHaveLength(4);
        expect(agentSettingsOf(status)).toBeNull();
        expect(agentSettingsOf({ ...status, features: [...status.features!, SETTINGS_AGENT_FEATURE] })).not.toBeNull();
        expect(runChoicesOf({ features: [WORK_LINK_FEATURE], work: status.work })).toBeNull();
    });

    it('the default, a default agent that cannot run (D3), none that can', () => {
        const c = sanitizeRunChoices(OFFER)!;
        expect(runDefaultChoice(c)).toEqual({ choice: { agent: 'claude', model: 'opus', effort: 'medium' } });
        const down = sanitizeRunChoices({ ...OFFER, default: { agent: 'codex', model: 'gpt-6-astra', effort: 'high' } })!;
        const d = runDefaultChoice(down);
        expect(d.choice).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        expect(d.defaultDown?.id).toBe('codex');
        expect(runChoiceChanged(down, d.choice)).toBe(true);
        const none = sanitizeRunChoices({ ...OFFER, agents: OFFER.agents.map(a => ({ ...a, ready: false, why: 'auth' })) })!;
        expect(runReadyCount(none)).toBe(0);
        expect(runDefaultChoice(none)).toEqual({ choice: none.default, defaultDown: none.agents[0] });
    });

    it('an agent chosen brings its model and effort (K1.3); the default agent the default\'s own', () => {
        const c = sanitizeRunChoices({ ...OFFER, default: { agent: 'claude', model: 'sonnet', effort: 'high' } })!;
        expect(runChoiceWithAgent(c, 'opencode')).toEqual({ agent: 'opencode', model: '', effort: '' });
        expect(runChoiceWithAgent(c, 'claude')).toEqual({ agent: 'claude', model: 'sonnet', effort: 'high' });
        expect(runChoiceWithAgent(c, 'nobody')).toBeNull();
        expect(runChoiceOffered(c, { agent: 'opencode', model: '', effort: '' })).toBe(true);
        expect(runChoiceOffered(c, { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' })).toBe(false);
        expect(runChoiceOffered(c, { agent: 'claude', model: 'haiku', effort: 'medium' })).toBe(false);
    });

    it('the agent is a choice with two agents of use (ready or the default); one agent: text', () => {
        expect(runAgentChoosable(sanitizeRunChoices(OFFER)!)).toBe(true);
        const one = sanitizeRunChoices({ ...OFFER, agents: [OFFER.agents[0], OFFER.agents[3]] })!;
        expect(runAgentChoosable(one)).toBe(false);
        // The default down and one other ready: still two to show.
        const down = sanitizeRunChoices({ ...OFFER, agents: [OFFER.agents[1], OFFER.agents[0]], default: { agent: 'codex', model: '', effort: '' } })!;
        expect(runAgentChoosable(down)).toBe(true);
    });

    it('the link work: always the three fields on screen, the default too (1212); no offer: today\'s link', () => {
        const c = sanitizeRunChoices(OFFER)!;
        const link = (extra: object) => researchSchemeUrl('work', { tree: TREE, workDo: 'loop', ...extra });
        expect(runChoiceParams(c, c.default)).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        expect(link({ runWith: runChoiceParams(c, c.default) })).toBe(`strom-research://work?tree=${TREE}&do=loop&agent=claude&model=opus&effort=medium`);
        expect(runChoiceParams(c, { agent: 'claude', model: 'sonnet', effort: 'medium' })).toEqual({ agent: 'claude', model: 'sonnet', effort: 'medium' });
        // An older research (no offer) or no choice: nothing, the link as before.
        expect(runChoiceParams(null, c.default)).toEqual({});
        expect(runChoiceParams(c, null)).toEqual({});
        expect(link({ runWith: runChoiceParams(null, c.default) })).toBe(`strom-research://work?tree=${TREE}&do=loop`);
        expect(runChoiceParams(c, { agent: 'opencode', model: '', effort: '' })).toEqual({ agent: 'opencode', model: '', effort: '' });
        expect(link({ runWith: { agent: 'opencode', model: '', effort: '' } }))
            .toBe(`strom-research://work?tree=${TREE}&do=loop&agent=opencode&model=&effort=`);
        // Every kind: a count, a direction, the tasks of "Process now".
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: 5, research: 'G0002', runWith: { model: 'sonnet' } }))
            .toBe(`strom-research://work?tree=${TREE}&do=tasks&n=5&research=G0002&model=sonnet`);
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', workTasks: ['T0388', 'T0390'], runWith: { model: 'opus', effort: 'high' } }))
            .toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0388,T0390&model=opus&effort=high`);
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'loop', research: 'G0002', runWith: { agent: 'codex' } }))
            .toBe(`strom-research://work?tree=${TREE}&do=loop&research=G0002&agent=codex`);
        // An OpenCode model with its provider: encoded.
        expect(link({ runWith: { model: 'anthropic/claude-opus-4' } })).toBe(`strom-research://work?tree=${TREE}&do=loop&model=anthropic%2Fclaude-opus-4`);
        // Never text, never the agent twice.
        expect(link({ runWith: { model: 'opus & more' } })).toBeNull();
        expect(link({ runWith: { effort: 'HIGH!' } })).toBeNull();
        expect(link({ runWith: { agent: 'Codex CLI' } })).toBeNull();
        expect(link({ research: 'G0002', agent: 'claude', runWith: { agent: 'codex' } })).toBeNull();
        // Without runWith the agent still only with a direction (run.agents).
        expect(link({ agent: 'codex' })).toBeNull();
    });


    // 1212: the default the app knew (Codex, its status not read again after the default changed in Settings) is
    // not the research's (Claude Code): Codex on screen goes into the link, never left to the research's default.
    it('a default the app knows older than the research\'s: the agent on screen still goes into the link (1212)', () => {
        const stale = sanitizeRunChoices({ ...structuredClone(OFFER), agents: OFFER.agents.map(a => a.id === 'codex' ? { ...a, ready: true } : a),
            default: { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' } })!;
        const onScreen = runDefaultChoice(stale).choice;
        expect(onScreen).toEqual({ agent: 'codex', model: 'gpt-6-astra', effort: 'medium' });
        expect(researchSchemeUrl('work', { tree: TREE, workDo: 'tasks', n: 24, runWith: runChoiceParams(stale, onScreen) }))
            .toBe(`strom-research://work?tree=${TREE}&do=tasks&n=24&agent=codex&model=gpt-6-astra&effort=medium`);
    });
    it('the body of POST settings/agent; refused shapes not sent', () => {
        expect(agentDefaultBody({ agent: 'codex', for: 'all' })).toEqual({ agent: 'codex', for: 'all' });
        expect(agentDefaultBody({ agent: 'claude', model: '', effort: 'high', for: 'tree' })).toEqual({ agent: 'claude', model: '', effort: 'high', for: 'tree' });
        expect(agentDefaultBody({ agent: 'Claude', for: 'all' })).toBeNull();
        expect(agentDefaultBody({ agent: 'claude', model: '<x>', for: 'all' })).toBeNull();
        expect(agentDefaultBody({ agent: 'claude', for: 'some' as 'all' })).toBeNull();
    });

    it('words: why an agent cannot, a choice as one line', () => {
        expect(choiceWhyText('missing', '')).toBe('not on this computer');
        expect(choiceWhyText('cli', '')).toBe('desktop app only, no command line');
        expect(choiceWhyText('auth', '')).toBe(strings.read.agentWhyAuth);
        // A model the service refused says so, not only that it does not work now (1224).
        expect(choiceWhyText('model', '')).toBe('the service refused the model');
        expect(choiceWhyText('odd', '')).toBe('not available now');
        const c = sanitizeRunChoices(OFFER)!;
        expect(choiceLabel(c.agents[0], c.default)).toBe('Claude Code · Opus (now Opus 5.5) · standard');
        expect(choiceLabel(c.agents[2], { agent: 'opencode', model: '', effort: '' })).toBe(`OpenCode · ${strings.read.bySettings}`);
        expect(choiceLabel(c.agents[0], c.default, { effort: false })).toBe('Claude Code · Opus (now Opus 5.5)');
        setLanguage('cs');
        expect(choiceLabel(c.agents[0], c.default)).toBe('Claude Code · Opus (teď Opus 5.5) · běžná');
    });

    it('the default without a model and a thoroughness says "as the agent is set" once (N2 of 11 Dec), in every language', () => {
        // The real bridge's shape: a fresh install's default (claude, model '', effort '').
        const c = sanitizeRunChoices({ ...OFFER, default: { agent: 'claude', model: '', effort: '' } })!;
        const want: Record<string, string> = {
            en: 'Claude Code · as the agent is set', cs: 'Claude Code · podle nastavení agenta',
        };
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
            setLanguage(lang);
            const by = strings.read.bySettings;
            expect(choiceLabel(c.agents[0], c.default), lang).toBe(want[lang] ?? `Claude Code · ${by}`);
            expect(choiceLabel(c.agents[0], c.default).split(by).length - 1, lang).toBe(1);
            // A model named: the thoroughness stays, even as the agent is set.
            expect(choiceLabel(c.agents[0], { agent: 'claude', model: 'opus', effort: '' }), lang).toMatch(new RegExp(` · ${by}$`));
            // No model, a thoroughness named: both said.
            expect(choiceLabel(c.agents[0], { agent: 'claude', model: '', effort: 'high' }), lang).toBe(`Claude Code · ${by} · ${strings.read.thorough.high}`);
        }
        setLanguage('en');
    });

    it('efforts up the scale whatever the research\'s order (N1 of 11 Dec): unknown after, "" where it was', () => {
        // The real bridge sends them so.
        const real = sanitizeRunChoices({ ...OFFER, agents: [{ ...OFFER.agents[0], efforts: ['medium', 'high', 'xhigh', 'low', ''] }] })!;
        expect(real.agents[0].efforts).toEqual(['low', 'medium', 'high', 'xhigh', '']);
        expect(sortEfforts(['max', 'turbo', 'low', '', 'medium', 'deep', 'minimal'])).toEqual(['minimal', 'low', 'medium', '', 'max', 'turbo', 'deep']);
        expect(sortEfforts(['', 'high', 'low'])).toEqual(['', 'low', 'high']);
        expect(sortEfforts(['xhigh', 'high'])).toEqual(['high', 'xhigh']);
        expect(sortEfforts([])).toEqual([]);
    });
});

describe('spec 181: what a run works with (runs[], runsEnded[])', () => {
    beforeEach(() => setLanguage('en'));
    afterEach(() => vi.unstubAllGlobals());

    const RUN = { id: 'run-8f2c', research: null, agent: 'codex', agentName: 'Codex', model: 'gpt-6-astra', modelName: 'gpt-6-astra',
        effort: 'medium', chosen: true, since: '2026-12-11T10:00:00Z', state: 'working' };

    it('model, effort and chosen only with run.choose; an older research: the agent alone', () => {
        const [older] = sanitizeRuns([RUN])!;
        expect(older).not.toHaveProperty('chosen');
        expect(older).not.toHaveProperty('effort');
        expect(runWithLabel(older, { effort: true })).toBe('Codex');
        const [run] = sanitizeRuns([RUN], true)!;
        expect(run).toMatchObject({ modelName: 'gpt-6-astra', effort: 'medium', chosen: true });
        expect(runWithLabel(run, { effort: true })).toBe('Codex · gpt-6-astra · standard');
        expect(runWithLabel(run, { effort: false })).toBe('Codex · gpt-6-astra');
        const [own] = sanitizeRuns([{ ...RUN, model: '', modelName: undefined, effort: '', chosen: false }], true)!;
        expect(own).not.toHaveProperty('chosen');
        expect(runWithLabel(own, { effort: true })).toBe(`Codex · ${strings.read.bySettings}`);
    });

    it('runsEnded: why model, the model and effort; the words of the end', () => {
        const ended = { id: 'run-5b20', research: 'G0003', agent: 'codex', model: 'gpt-6-astra', effort: 'medium',
            since: '2026-12-11T10:00:00Z', ended: '2026-12-11T10:05:00Z', why: 'model' };
        expect(sanitizeRunsEnded([ended])![0]).toMatchObject({ why: 'model' });
        expect(sanitizeRunsEnded([ended])![0]).not.toHaveProperty('model');
        const [e] = sanitizeRunsEnded([ended], true)!;
        expect(e).toMatchObject({ model: 'gpt-6-astra', effort: 'medium', why: 'model' });
        const [run] = liveRuns({ features: [RUN_LINES_FEATURE], working: [], runs: [], runsEnded: [e],
            agents: [{ id: 'codex', name: 'Codex' }], researches: [] }, Date.parse('2026-12-11T10:05:10Z'));
        expect(run.endedWhy).toBe('model');
        expect(runEndedText(run.endedWhy, run)).toBe('The run ended: Codex does not know the model gpt-6-astra or will not run it now.');
        setLanguage('cs');
        expect(runEndedText(run.endedWhy, run)).toBe('Běh skončil: Codex nezná model gpt-6-astra nebo ho teď nepustí.');
    });

    it('the one-off tag says the default in its title (none said: the tag\'s word)', () => {
        const c = sanitizeRunChoices(OFFER)!;
        expect(runOnceTitleText(c)).toBe('Started differently from the default (Claude Code · Opus (now Opus 5.5) · standard).');
        expect(runOnceTitleText(null)).toBe('one-off');
        // An agent of no thoroughness as the default: its label without one.
        const own = sanitizeRunChoices({ ...OFFER, default: { agent: 'opencode', model: '', effort: '' } })!;
        expect(runOnceTitleText(own)).toBe(`Started differently from the default (OpenCode · ${strings.read.bySettings}).`);
        setLanguage('de');
        expect(runOnceTitleText(null)).toBe(strings.live.runOnceTag);
    });

    it('postAgentDefault: the body, the new offer, a refusal with its why', async () => {
        const calls: { url: string; body: string }[] = [];
        let answer: { status: number; json: unknown } = { status: 200, json: { work: { choices: OFFER } } };
        vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
            calls.push({ url, body: init.body });
            return { status: answer.status, json: async () => answer.json, headers: { get: () => null } };
        });
        const ok = await postAgentDefault('http://127.0.0.1:1/tok', { agent: 'opencode', for: 'tree' });
        expect(calls[0].url).toContain('/tok/settings/agent');
        expect(JSON.parse(calls[0].body)).toEqual({ agent: 'opencode', for: 'tree' });
        expect(ok.ok && ok.choices?.default.agent).toBe('claude');
        answer = { status: 409, json: { code: 'settings.agent.ready', why: 'limit', resets: '2026-12-11T18:00:00Z' } };
        const refused = await postAgentDefault('http://127.0.0.1:1/tok', { agent: 'codex', for: 'all' });
        expect(!refused.ok && refused.agentWhy).toEqual({ why: 'limit', resets: '2026-12-11T18:00:00Z' });
        answer = { status: 409, json: { code: 'settings.agent.archive' } };
        const archive = await postAgentDefault('http://127.0.0.1:1/tok', { agent: 'codex', for: 'all' });
        expect(!archive.ok && archive.code).toBe('archive');
        expect(calls).toHaveLength(3);
        const notSent = await postAgentDefault('http://127.0.0.1:1/tok', { agent: 'Not An Id', for: 'all' });
        expect(notSent.ok).toBe(false);
        expect(calls).toHaveLength(3);
    });
});

describe('spec 181: the device says where the default changes', () => {
    it('names the computer, or the research\'s computer when its name is not known', () => {
        setLanguage('cs');
        expect(strings.research.agentOnPc('Pracovna')).toBe('Výchozího agenta, model a důkladnost jde změnit na počítači Pracovna.');
        expect(strings.research.agentOnPc('')).toBe('Výchozího agenta, model a důkladnost jde změnit na počítači výzkumu.');
        setLanguage('en');
        expect(strings.research.agentOnPc('')).toBe('The default agent, model and thoroughness can be changed on the research’s computer.');
    });
});
