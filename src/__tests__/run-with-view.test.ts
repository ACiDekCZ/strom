/**
 * spec 181 §2 (K2.1, K2.2, K1.3, K2.4): the block "Agent" of a run's start dialog from the research's offer – the
 * line of what the run works with, "one-off" and "Default", the panel's options, the default that cannot run (D3),
 * the agent chosen that stopped, no agent – and the link `work` it builds (all three fields, the default too: 1212).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { runChoiceParams, sanitizeRunChoices, type RunChoices } from '../run-choices.js';
import { runWithAfter, runWithHtml, runWithStart, runWithView } from '../ui/run-with-view.js';
import { pickedWorkQueue, queueWorkParams, runWithDiag } from '../ui/queue-work-dialog.js';
import { researchSchemeUrl } from '../research-link.js';
import { setLanguage } from '../strings.js';

const TREE = '0b9e1c2a-4f3d-4c5e-8a7b-1d2e3f4a5b6c';

const OFFER = {
    agents: [
        { id: 'claude', name: 'Claude Code', ready: true,
            models: [{ id: 'opus', name: 'Opus', nowName: 'Opus 5.5' }, { id: 'sonnet', name: 'Sonnet' }, { id: '', name: '' }],
            efforts: ['low', 'medium', 'high', 'xhigh'], default: { model: 'opus', effort: 'medium' } },
        { id: 'codex', name: 'Codex', ready: false, why: 'limit', resets: '',
            models: [{ id: 'gpt-6-astra', name: 'gpt-6-astra' }, { id: '', name: '' }], efforts: ['low', 'medium', 'high'],
            default: { model: 'gpt-6-astra', effort: 'medium' } },
        { id: 'opencode', name: 'OpenCode', ready: true, models: [{ id: '', name: '' }, { id: 'qwen3', name: 'qwen3' }], efforts: [], default: { model: '', effort: '' } },
        { id: 'grok', name: 'Grok Build', ready: false, why: 'missing', models: [], efforts: [], default: { model: '', effort: '' } },
    ],
    default: { agent: 'claude', model: 'opus', effort: 'medium' },
    own: { agent: false, model: false, effort: false },
};

const offer = (patch: Record<string, unknown> = {}): RunChoices => sanitizeRunChoices({ ...structuredClone(OFFER), ...patch })!;
const agentsWith = (f: (a: Record<string, unknown>) => Record<string, unknown>) => structuredClone(OFFER).agents.map(a => f(a));

describe('spec 181 §2: the block "Agent" of a run\'s start', () => {
    beforeEach(() => setLanguage('en'));

    it('opens with the default, collapsed: its line with "(default)", no one-off, the link with the default (1212)', () => {
        const c = offer();
        const chosen = runWithStart(c);
        expect(chosen).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        const v = runWithView(c, chosen);
        expect(v.summary).toBe('Claude Code · Opus (now Opus 5.5) · standard');
        expect(v).toMatchObject({ isDefault: true, changed: false, reset: false, held: '', blocks: false, noAgent: false, agentSelect: true });
        const html = runWithHtml(v, { open: false });
        expect(html).toContain('<small>(default)</small>');
        expect(html).not.toContain('read-who-tag');
        expect(html).not.toContain('id="queue-work-refine"');
        expect(html).toContain('aria-expanded="false"');
        // The default too goes into the link (1212): the research takes it as its own default.
        expect(runChoiceParams(c, chosen)).toEqual({ ...c.default });
        expect(queueWorkParams('loop', '', { runWith: runChoiceParams(c, chosen) })).toEqual({ workDo: 'loop', runWith: { ...c.default } });
    });

    it('the panel: agents (those that cannot run disabled with why, the default said), the models and thoroughness of the agent', () => {
        const c = offer();
        const v = runWithView(c, runWithStart(c));
        expect(v.agents).toEqual([
            { value: 'claude', text: 'Claude Code (default)', disabled: false },
            { value: 'codex', text: 'Codex – limit reached', disabled: true },
            { value: 'opencode', text: 'OpenCode', disabled: false },
            { value: 'grok', text: 'Grok Build – not on this computer', disabled: true },
        ]);
        expect(v.models.map(m => m.text)).toEqual(['Opus (now Opus 5.5) (default)', 'Sonnet', 'as the agent is set']);
        expect(v.efforts!.map(e => e.text)).toEqual(['quick', 'standard (default)', 'higher', 'highest']);
        const html = runWithHtml(v, { open: true });
        expect(html).toContain('class="read-refine read-refine--run" id="queue-work-refine"');
        expect(html).toMatch(/<div class="read-refine-cols" aria-hidden="true"><span>Agent<\/span><span>Model<\/span><span>Thoroughness<\/span><\/div>/);
        expect(html).toContain('<p class="read-refine-foot-line">For this run only; the default stays.</p>');
        expect(html).not.toContain('queue-work__with-once');
        expect(html).toContain('<option value="codex" disabled>');
    });

    it('a model and thoroughness changed: one-off with the default in its title, Default, the once line; the link all three', () => {
        const c = offer();
        let chosen = runWithAfter(c, runWithStart(c), 'model', 'sonnet');
        chosen = runWithAfter(c, chosen, 'effort', 'high');
        const v = runWithView(c, chosen);
        expect(v.summary).toBe('Claude Code · Sonnet · higher');
        expect(v).toMatchObject({ isDefault: false, changed: true, reset: true });
        const html = runWithHtml(v, { open: false });
        expect(html).toContain('title="Started differently from the default (Claude Code · Opus (now Opus 5.5) · standard).">one-off</span>');
        expect(html).toContain('data-act="with-reset">Default</button>');
        expect(html).toContain('<p class="queue-work__with-once">For this run only; the default stays.</p>');
        expect(runChoiceParams(c, chosen)).toEqual({ agent: 'claude', model: 'sonnet', effort: 'high' });
        const p = queueWorkParams('tasks', '3', { runWith: runChoiceParams(c, chosen) });
        expect(researchSchemeUrl('work', { tree: TREE, ...p! })).toBe(`strom-research://work?tree=${TREE}&do=tasks&n=3&agent=claude&model=sonnet&effort=high`);
        // Default: the default back.
        expect(runWithStart(c)).toEqual(c.default);
    });

    it('another agent brings its own model and thoroughness (K1.3); none for an agent without one; the link with agent= and a direction', () => {
        const c = offer();
        const chosen = runWithAfter(c, runWithStart(c), 'agent', 'opencode');
        expect(chosen).toEqual({ agent: 'opencode', model: '', effort: '' });
        const v = runWithView(c, chosen);
        expect(v.summary).toBe('OpenCode · as the agent is set');
        expect(v.efforts).toBeNull();
        expect(runWithHtml(v, { open: true })).toContain('<span class="read-refine-noeffort">no choice of thoroughness</span>');
        expect(runChoiceParams(c, chosen)).toEqual({ agent: 'opencode', model: '', effort: '' });
        const p = queueWorkParams('loop', '', { research: 'G0002', runWith: runChoiceParams(c, chosen) });
        expect(p).toEqual({ workDo: 'loop', research: 'G0002', runWith: { agent: 'opencode', model: '', effort: '' } });
        expect(researchSchemeUrl('work', { tree: TREE, ...p! })).toBe(`strom-research://work?tree=${TREE}&do=loop&research=G0002&agent=opencode&model=&effort=`);
        // Back to the default agent: the research's default again.
        expect(runWithAfter(c, chosen, 'agent', 'claude')).toEqual(c.default);
    });

    it('the default cannot run now (D3): the first agent that can, its sentence, one-off but no Default', () => {
        const c = offer({ default: { agent: 'codex', model: 'gpt-6-astra', effort: 'medium' } });
        const chosen = runWithStart(c);
        expect(chosen).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        const v = runWithView(c, chosen);
        expect(v.held).toBe('The default Codex is not available now: limit reached. Claude Code is selected.');
        expect(v).toMatchObject({ changed: true, reset: false, blocks: false });
        expect(v.agents[1].text).toBe('Codex (default) – limit reached');
        const html = runWithHtml(v, { open: false });
        expect(html).toContain('one-off');
        expect(html).not.toContain('with-reset');
        expect(runChoiceParams(c, chosen)).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
    });

    it('the agent chosen stopped while the dialog is open: the line stays, its sentence, the start held', () => {
        const c = offer();
        const chosen = runWithAfter(c, runWithStart(c), 'agent', 'opencode');
        const later = offer({ agents: agentsWith(a => a.id === 'opencode' ? { ...a, ready: false, why: 'auth' } : a) });
        const v = runWithView(later, chosen);
        expect(v.summary).toBe('OpenCode · as the agent is set');
        expect(v.held).toBe('OpenCode is not available now: sign-in expired. Another agent can be picked.');
        expect(v.blocks).toBe(true);
        // Still selectable to show it, though it cannot run.
        expect(v.agents.find(a => a.value === 'opencode')).toMatchObject({ disabled: false });
        // One agent of use left besides it: still a select, to pick another.
        expect(v.agentSelect).toBe(true);
    });

    it('no agent can run: noAgent (the footer says it, the start held), no sentence of its own', () => {
        const c = offer({ agents: agentsWith(a => ({ ...a, ready: false, why: a.why ?? 'limit' })) });
        const v = runWithView(c, runWithStart(c));
        expect(v.noAgent).toBe(true);
        expect(v.held).toBe('');
        // Change shows all of them disabled with why.
        expect(v.agentSelect).toBe(true);
        expect(v.isDefault).toBe(true);
    });

    it('one agent of use: no Agent column (is-two), the agent only in the line', () => {
        const c = offer({ agents: agentsWith(a => a.id === 'opencode' ? { ...a, ready: false, why: 'missing' } : a) });
        const v = runWithView(c, runWithStart(c));
        expect(v.agentSelect).toBe(false);
        const html = runWithHtml(v, { open: true });
        expect(html).toContain('read-refine--run is-two');
        expect(html).not.toContain('data-field="agent"');
        expect(html).toMatch(/<span>Model<\/span><span>Thoroughness<\/span><\/div>/);
        expect(v.summary).toBe('Claude Code · Opus (now Opus 5.5) · standard');
    });

    it('Codex older than its catalog with a model it may not know: the readers\' note, it can still start', () => {
        const c = offer({ agents: agentsWith(a => a.id === 'codex'
            ? { ...a, ready: true, why: '', catalogNewer: { catalog: '0.130', installed: '0.120' }, models: [{ id: 'gpt-6-astra', name: 'gpt-6-astra', unsure: true }] } : a) });
        const chosen = runWithAfter(c, runWithStart(c), 'agent', 'codex');
        const v = runWithView(c, chosen);
        expect(v.unsure).toBe(true);
        expect(v.blocks).toBe(false);
        const html = runWithHtml(v, { open: true, how: false });
        expect(html).toContain('data-note="catalog-newer"');
        expect(html).toContain('id="queue-work-how" hidden');
        expect(runWithHtml(v, { open: true, how: true })).not.toContain('id="queue-work-how" hidden');
    });

    it('German: the texts of the block', () => {
        setLanguage('de');
        const c = offer();
        const v = runWithView(c, runWithAfter(c, runWithStart(c), 'effort', 'high'));
        const html = runWithHtml(v, { open: true });
        expect(v.summary).toBe('Claude Code · Opus (jetzt Opus 5.5) · höher');
        expect(html).toContain('>einmalig</span>');
        expect(html).toContain('>Standard</button>');
        expect(html).toContain('Ändern');
        expect(html).toContain('Nur für diesen Lauf; der Standard bleibt.');
    });
});

describe('spec 181 §2: the link of a run with its choice', () => {
    it('with every kind: loop, a count, a direction, chosen tasks; never with a direction\'s agent', () => {
        const w = { agent: 'opencode' };
        expect(queueWorkParams('loop', '', { runWith: {} })).toEqual({ workDo: 'loop' });
        expect(queueWorkParams('tasks', '4', { runWith: w })).toEqual({ workDo: 'tasks', n: '4', runWith: w });
        expect(queueWorkParams('loop', '', { tasks: ['T0391', 'T0392'], runWith: w })).toEqual({ workDo: 'tasks', workTasks: ['T0391', 'T0392'], runWith: w });
        expect(queueWorkParams('loop', '', { tasks: [] })).toBeNull();
        const p = queueWorkParams('loop', '', { tasks: ['T0391'], runWith: { effort: 'low' } });
        expect(researchSchemeUrl('work', { tree: TREE, ...p! })).toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0391&effort=low`);
        // A direction's agent of run.agents and the run's own agent never together.
        const both = queueWorkParams('loop', '', { research: 'G0002', agent: 'codex', runWith: w });
        expect(researchSchemeUrl('work', { tree: TREE, ...both! })).toBeNull();
    });
});

describe('spec 181 §3: "Process now" on exactly its tasks', () => {
    it('First up and More of the chosen tasks, as the status says them; one it does not carry yet by its id', () => {
        const queue = [
            { id: 'T0390', text: 'Other task', state: 'next' as const },
            { id: 'T0412', text: 'Baptism of Ludmila', state: 'next' as const, own: 'next' as const, pos: 1 },
            { id: 'T0413', text: 'Marriage of Ludmila', state: 'parked' as const, offLine: 'never' as const, pos: 2 },
        ];
        expect(pickedWorkQueue({ queue }, ['T0412', 'T0413', 'T0414'])).toEqual([
            { id: 'T0412', text: 'Baptism of Ludmila', state: 'next', pos: 1 },
            { id: 'T0413', text: 'Marriage of Ludmila', state: 'next', pos: 2 },
            { id: 'T0414', text: '', state: 'next' },
        ]);
    });

    it('the run\'s start in the console: the choice, the default known and how old, the link (1212)', () => {
        const c = offer();
        const chosen = runWithAfter(c, runWithStart(c), 'agent', 'opencode');
        const url = `strom-research://work?tree=${TREE}&do=loop&agent=opencode&model=&effort=`;
        expect(runWithDiag({ choices: c, chosen, seenAt: Date.UTC(2026, 11, 12, 5, 32, 0) }, url, Date.UTC(2026, 11, 12, 5, 33, 30))).toEqual({
            chosen: { agent: 'opencode', model: '', effort: '' }, knownDefault: { ...c.default },
            defaultSeen: '2026-12-12T05:32:00.000Z', defaultAgeSec: 90, link: url,
        });
        expect(runWithDiag({ choices: c, chosen, seenAt: null }, url, 0)).toMatchObject({ defaultSeen: null, defaultAgeSec: null });
    });

    it('the link: do=tasks&task= with the three fields, the default too (1212)', () => {
        setLanguage('en');
        const c = offer();
        const tasks = ['T0412', 'T0413', 'T0414'];
        const same = queueWorkParams('loop', '', { tasks, runWith: runChoiceParams(c, runWithStart(c)) });
        expect(researchSchemeUrl('work', { tree: TREE, ...same! })).toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0412,T0413,T0414&agent=claude&model=opus&effort=medium`);
        const chosen = runWithAfter(c, runWithStart(c), 'agent', 'opencode');
        const other = queueWorkParams('loop', '', { tasks, runWith: runChoiceParams(c, chosen) });
        expect(researchSchemeUrl('work', { tree: TREE, ...other! }))
            .toBe(`strom-research://work?tree=${TREE}&do=tasks&task=T0412,T0413,T0414&agent=opencode&model=&effort=`);
    });
});
