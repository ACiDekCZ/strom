/**
 * spec 181 §1 (K1.1–K1.4): what the agent's box of Research for this tree draws from the research's offer, the body
 * of each write of the default (`POST settings/agent`), the sentence once saved and the sentence of a refusal.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { sanitizeRunChoices, type RunChoices } from '../run-choices.js';
import {
    agentDefaultAfter, agentDefaultChange, agentDefaultForTree, agentDefaultRefusal, agentDefaultSaved, agentDefaultView,
} from '../ui/agent-default-view.js';
import type { DirectionWriteRefused } from '../research-directions-write.js';
import { setLanguage } from '../strings.js';

const OFFER = {
    agents: [
        { id: 'claude', name: 'Claude Code', ready: true,
            models: [{ id: 'opus', name: 'Opus', nowName: 'Opus 5.5' }, { id: 'sonnet', name: 'Sonnet' }, { id: '', name: '' }],
            efforts: ['low', 'medium', 'high', ''], default: { model: 'opus', effort: 'medium' } },
        { id: 'codex', name: 'Codex', ready: false, why: 'limit', resets: '',
            models: [{ id: 'gpt-6-astra', name: 'gpt-6-astra' }, { id: '', name: '' }], efforts: ['low', 'medium', 'high', ''],
            default: { model: 'gpt-6-astra', effort: 'high' } },
        { id: 'opencode', name: 'OpenCode', ready: true, models: [{ id: '', name: '' }, { id: 'qwen3', name: 'qwen3' }], efforts: [], default: { model: '', effort: '' } },
        { id: 'grok', name: 'Grok Build', ready: false, why: 'missing', models: [], efforts: [], default: { model: '', effort: '' } },
    ],
    default: { agent: 'claude', model: 'opus', effort: 'medium' },
    own: { agent: false, model: false, effort: false },
};

const offer = (patch: Record<string, unknown> = {}): RunChoices => sanitizeRunChoices({ ...OFFER, ...patch })!;

const refused = (patch: Partial<DirectionWriteRefused>): DirectionWriteRefused =>
    ({ ok: false, code: 'unknown', status: 0, errorCode: '', retryAfter: null, reason: '', ...patch });

describe('spec 181 §1: the agent\'s box from the offer', () => {
    beforeEach(() => setLanguage('en'));

    it('two or more agents of use: the agent a select, those that cannot run here disabled with why; model and thoroughness of the default', () => {
        const v = agentDefaultView(offer());
        expect(v.agentSelect).toBe(true);
        expect(v.agents).toEqual([
            { value: 'claude', text: 'Claude Code', disabled: false },
            { value: 'codex', text: 'Codex – limit reached', disabled: true },
            { value: 'opencode', text: 'OpenCode', disabled: false },
            { value: 'grok', text: 'Grok Build – not on this computer', disabled: true },
        ]);
        expect(v.models.map(m => [m.value, m.text])).toEqual([['opus', 'Opus (now Opus 5.5)'], ['sonnet', 'Sonnet'], ['', 'as the agent is set']]);
        expect(v.efforts!.map(e => e.value)).toEqual(['low', 'medium', 'high', '']);
        expect(v.shown).toEqual({ agent: 'claude', model: 'opus', effort: 'medium' });
        expect(v.forTree).toBe(false);
        expect(v.defaultDown).toBe('');
    });

    it('one agent of use: the agent stays text, model and thoroughness are chosen', () => {
        const c = offer({ agents: OFFER.agents.filter(a => a.id !== 'opencode'), default: OFFER.default });
        expect(agentDefaultView(c).agentSelect).toBe(false);
        expect(agentDefaultView(c).models.length).toBe(3);
    });

    it('an agent without thoroughness: no Thoroughness row', () => {
        const c = offer({ default: { agent: 'opencode', model: '', effort: '' } });
        const v = agentDefaultView(c);
        expect(v.efforts).toBeNull();
        expect(v.text).toEqual({ agent: 'OpenCode', model: 'as the agent is set', effort: '' });
    });

    it('the default that cannot run now stays chosen (selectable to show it) with its sentence (D3)', () => {
        const c = offer({ default: { agent: 'codex', model: 'gpt-6-astra', effort: 'high' } });
        const v = agentDefaultView(c);
        expect(v.shown.agent).toBe('codex');
        expect(v.agents.find(a => a.value === 'codex')).toEqual({ value: 'codex', text: 'Codex – limit reached', disabled: false });
        expect(v.defaultDown).toBe('The default Codex is not available now: limit reached. Runs from the app offer another agent.');
    });

    it('"Only for this tree" on when the tree has its own value', () => {
        expect(agentDefaultForTree(offer())).toBe(false);
        expect(agentDefaultForTree(offer({ own: { model: true } }))).toBe(true);
        expect(agentDefaultView(offer({ own: { effort: true } })).forTree).toBe(true);
        expect(agentDefaultView(offer(), undefined, true).forTree).toBe(true);
    });

    it('a model the offer does not name is shown, not lost', () => {
        const c = offer({ default: { agent: 'claude', model: 'haiku', effort: 'medium' } });
        expect(agentDefaultView(c).models[0]).toEqual({ value: 'haiku', text: 'haiku', disabled: false });
    });
});

describe('spec 181 §1: the writes', () => {
    beforeEach(() => setLanguage('en'));
    const c = offer();

    it('a new agent brings its own model and thoroughness (K1.3); a model or thoroughness only itself', () => {
        expect(agentDefaultAfter(c, c.default, 'agent', 'opencode')).toEqual({ agent: 'opencode', model: '', effort: '' });
        expect(agentDefaultAfter(c, c.default, 'model', 'sonnet')).toEqual({ agent: 'claude', model: 'sonnet', effort: 'medium' });
        expect(agentDefaultAfter(c, c.default, 'effort', 'high')).toEqual({ agent: 'claude', model: 'opus', effort: 'high' });
        expect(agentDefaultAfter(c, c.default, 'agent', 'nobody')).toEqual(c.default);
    });

    it('the body: the agent alone, with the model, with the effort, all three for the switch; for by the switch', () => {
        const shown = { agent: 'claude', model: 'sonnet', effort: 'high' };
        expect(agentDefaultChange('agent', shown, false)).toEqual({ agent: 'claude', for: 'all' });
        expect(agentDefaultChange('model', shown, true)).toEqual({ agent: 'claude', model: 'sonnet', for: 'tree' });
        expect(agentDefaultChange('effort', shown, false)).toEqual({ agent: 'claude', effort: 'high', for: 'all' });
        expect(agentDefaultChange('scope', shown, true)).toEqual({ agent: 'claude', model: 'sonnet', effort: 'high', for: 'tree' });
    });

    it('saved: the label and the value said; the switch its sentence', () => {
        expect(agentDefaultSaved(c, 'model', { ...c.default, model: 'sonnet' }, false)).toBe('Saved: Model Sonnet');
        expect(agentDefaultSaved(c, 'agent', { agent: 'opencode', model: '', effort: '' }, false)).toBe('Saved: Agent OpenCode');
        expect(agentDefaultSaved(c, 'effort', { ...c.default, effort: 'high' }, false)).toBe('Saved: Thoroughness higher');
        expect(agentDefaultSaved(c, 'scope', c.default, true)).toMatch(/^Applies only to this tree/);
    });

    it('refused: busy with Try again, no answer, the research\'s sentence, the agent not ready, a device, an archive, anything else', () => {
        expect(agentDefaultRefusal(refused({ code: 'busy', status: 503, reason: 'busy' }), 'Codex', 'Pracovna'))
            .toEqual({ away: false, text: 'The research is busy. It will work again shortly.', retry: true });
        expect(agentDefaultRefusal(refused({ code: 'network' }), 'Codex', '')).toMatchObject({ away: false, retry: false });
        expect(agentDefaultRefusal(refused({ code: 'conflict', status: 409, reason: 'Codex se teď vybrat nedá.' }), 'Codex', ''))
            .toEqual({ away: false, text: 'Codex se teď vybrat nedá.', retry: false });
        expect(agentDefaultRefusal(refused({ code: 'conflict', status: 409, errorCode: 'settings.agent.ready', agentWhy: { why: 'auth', resets: '' } }), 'Codex', ''))
            .toEqual({ away: false, text: 'Codex cannot be chosen now: sign-in expired.', retry: false });
        expect(agentDefaultRefusal(refused({ code: 'app-only', status: 403, errorCode: 'settings.agent.device' }), 'Codex', 'Pracovna'))
            .toEqual({ away: false, text: 'The default agent, model and thoroughness can be changed on Pracovna.', retry: false });
        expect(agentDefaultRefusal(refused({ code: 'archive', status: 409, errorCode: 'settings.agent.archive' }), 'Codex', '')).toEqual({ away: true });
        expect(agentDefaultRefusal(refused({ code: 'failed', status: 500 }), 'Codex', '')).toMatchObject({ away: false, retry: false });
    });
});
