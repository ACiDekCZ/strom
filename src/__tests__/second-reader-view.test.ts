/**
 * spec 193 §1–§3, §6 (K1.1, K1.3): what "Second reader of images" draws from the research's setting and the
 * readers' offer: the three modes, the first turning on, one agent alone, a reader that cannot read now, a phone;
 * the sentences once saved and refused. And where who read an image may be used at all (never by an output).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, beforeEach } from 'vitest';
import { sanitizeReadChoices, type ReadChoices } from '../read-choices.js';
import type { SecondReader } from '../second-reader.js';
import type { DirectionWriteRefused } from '../research-directions-write.js';
import { secondReaderRefusal, secondReaderSaved, secondReaderSettingHtml, type SecondReaderInput } from '../ui/second-reader-view.js';
import { setLanguage } from '../strings.js';

const claude = { agent: 'claude', model: 'opus', effort: 'high' };
const codex = { agent: 'codex', model: '', effort: 'high' };
const offer = (codexMore: object = {}, only = false): ReadChoices => sanitizeReadChoices({
    agents: [
        { id: 'claude', name: 'Claude Code', ready: true, models: [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }], efforts: ['high', 'low'] },
        ...(only ? [] : [{ id: 'codex', name: 'Codex', ready: true, models: [{ id: '', name: '' }], efforts: ['low', 'high'], ...codexMore }]),
    ],
    default: [claude, only ? claude : codex],
}, true)!;
const sr = (more: Partial<SecondReader> = {}): SecondReader => ({ mode: 'off', first: claude, from: 'computer', ...more });
/** The group as text, with the few readings of it a test needs. */
const draw = (o: Partial<SecondReaderInput>) => {
    const html = secondReaderSettingHtml({ sr: sr(), choices: offer(), up: true, ...o });
    const unesc = (s: string): string => s.replace(/<[^>]*>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const inner = (re: RegExp): string => unesc(re.exec(html)?.[1] ?? '');
    const controls = [...html.matchAll(/<(?:input|select)[^>]*>/g)].map(m => m[0]);
    const select = (name: string): string => new RegExp(`id="research-second-${name}"[\\s\\S]*?</select>`).exec(html)?.[0] ?? '';
    return {
        html, controls, select,
        /** The control's own tag, '' not drawn. */
        control: (id: string): string => controls.find(c => c.includes(`id="research-second-${id}"`)) ?? '',
        mode: /value="(\w+)"/.exec(controls.find(c => c.includes('type="radio"') && / checked/.test(c)) ?? '')?.[1],
        labels: [...html.matchAll(/<dt[^>]*>([\s\S]*?)<\/dt>/g)].map(m => unesc(m[1])),
        values: (name: string): string[] => [...select(name).matchAll(/<option value="([^"]*)"/g)].map(m => m[1]),
        picked: (name: string): string => unesc(/<option[^>]* selected[^>]*>([^<]*)/.exec(select(name))?.[1] ?? ''),
        note: inner(/<p class="research-tree-choice__note is-quiet">([\s\S]*?)<\/p>/),
        wait: inner(/<p class="research-second__wait"[^>]*>([\s\S]*?)<\/p>/),
        device: inner(/<p class="research-second__device">([\s\S]*?)<\/p>/),
    };
};

describe('the group of the second reader', () => {
    beforeEach(() => setLanguage('en'));

    it('off: three choices, no reader and no scope; the tree\'s own off can be given back', () => {
        const h = draw({});
        expect(h.mode).toBe('off');
        expect(h.controls.length).toBe(3);
        expect(h.html).not.toContain('<dl');
        expect(draw({ sr: sr({ reader: codex }) }).html).not.toContain('<dl');
        const own = draw({ sr: sr({ reader: codex, from: 'tree' }) });
        expect(own.labels).toEqual([]);
        expect(own.control('scope')).toContain(' checked');
    });

    it('on: the reader\'s rows, the thoroughness from the quickest; the switch of verification only when uncertain and known', () => {
        const h = draw({ sr: sr({ mode: 'smart', reader: codex, verify: 'always' }) });
        expect(h.mode).toBe('smart');
        expect(h.labels).toEqual(['Agent', 'Model', 'Thoroughness']);
        expect(h.picked('agent')).toBe('Codex');
        expect(h.values('effort')).toEqual(['low', 'high']);
        expect(h.control('verify')).toContain(' checked');
        expect(h.control('scope')).not.toContain(' checked');
        expect(h.note).toBe('');
        expect(draw({ sr: sr({ mode: 'smart', reader: codex }) }).control('verify')).toBe('');
        expect(draw({ sr: sr({ mode: 'always', reader: codex, verify: 'always' }) }).control('verify')).toBe('');
        // No mark: every choice goes through the bridge.
        expect(h.html).not.toMatch(/open-mark|ai-badge/);
    });

    it('the first turning on: chosen but not saved, an agent to choose, nothing else', () => {
        const h = draw({ want: 'always' });
        expect(h.mode).toBe('always');
        expect(h.wait).toBe('Turns on once an agent is chosen. Nothing is saved until then.');
        expect(h.labels).toEqual(['Agent']);
        expect(h.picked('agent')).toBe('Choose an agent…');
        expect(h.control('scope') + h.control('verify')).toBe('');
    });

    it('one agent alone: its name as text with a quiet sentence, its model still a choice', () => {
        const h = draw({ choices: offer({}, true), sr: sr({ mode: 'always', reader: claude }) });
        expect(h.control('agent')).toBe('');
        expect(h.note).toBe('Only Claude Code is on this computer. Another agent would find more mistakes.');
        expect(h.picked('model')).toBe('Opus');
        // No offer at all says nothing of what is on the computer.
        expect(draw({ choices: null, sr: sr({ mode: 'always', reader: codex }) }).note).toBe('');
    });

    it('the same agent and model as the first reader: a quiet sentence', () => {
        expect(draw({ sr: sr({ mode: 'always', reader: { ...claude, effort: 'low' } }) }).note)
            .toBe('Same agent and model as the first reader. Another agent finds more mistakes.');
    });

    it('cannot read now: the limit, a sign-in with the way to the research, not on this computer', () => {
        const on = sr({ mode: 'always', reader: codex });
        expect(draw({ sr: { ...on, held: { why: 'limit', resets: '' } } }).note)
            .toBe('Codex cannot read now: limit reached. The research goes on without the extra check for now.');
        const auth = draw({ sr: on, choices: offer({ ready: false, why: 'auth' }), canOpen: true });
        expect(auth.note).toContain('Codex cannot read now: sign-in expired.');
        expect(auth.note).toContain('Signing in is possible in the research.');
        expect(auth.html).toMatch(/id="research-second-open"[^>]*>[\s\S]*open-mark/);
        expect(draw({ sr: on, choices: offer({ ready: false, why: 'auth' }) }).html).not.toContain('research-second-open');
        const gone = draw({ sr: on, choices: offer({ ready: false, why: 'missing' }) });
        expect(gone.note).toBe('Codex is not on this computer. The research goes on without the extra check; another agent can be chosen.');
        expect(gone.picked('agent')).toBe('Codex – not on this computer');
    });

    it('a phone: only Off can be chosen, the reader is text, where it is changed', () => {
        const h = draw({ sr: sr({ mode: 'smart', reader: codex, verify: 'mode' }), device: true, pc: 'Studio' });
        expect(['off', 'smart', 'always'].map(m => / disabled/.test(h.control(`mode-${m}`)))).toEqual([false, true, true]);
        expect(h.html).not.toContain('<select');
        expect(h.control('scope')).toBe('');
        expect(h.control('verify')).toContain(' disabled');
        expect(h.device).toContain('Studio');
        expect(h.labels).toEqual(['Agent', 'Model', 'Thoroughness']);
    });

    it('without the bridge: the last values, nothing to change', () => {
        const h = draw({ sr: sr({ mode: 'always', reader: codex }), up: false });
        expect(h.mode).toBe('always');
        expect(h.controls.every(c => / disabled/.test(c))).toBe(true);
    });

    it('text from the research is never markup', () => {
        expect(draw({ sr: sr({ mode: 'always', reader: codex }), choices: offer({ name: '<img src=x>' }) }).html).not.toContain('<img');
    });
});

describe('the sentences of a write', () => {
    beforeEach(() => setLanguage('en'));
    const refused = (o: Partial<DirectionWriteRefused>): DirectionWriteRefused => ({ ok: false, code: 'conflict', status: 409, errorCode: '', retryAfter: null, reason: '', ...o });

    it('saved', () => {
        const on = sr({ mode: 'smart', reader: codex, verify: 'always' });
        expect(secondReaderSaved('mode', on, offer())).toBe('Saved: Second reader of images When uncertain');
        expect(secondReaderSaved('verify', on, offer())).toBe('Saved: Always for verification tasks');
        expect(secondReaderSaved('verify', { ...on, verify: 'mode' }, offer())).toBe('Saved: Always for verification tasks Off');
        expect(secondReaderSaved('agent', { ...on, held: { why: 'limit', resets: '' } }, offer())).toBe('Saved: Agent Codex');
        expect(secondReaderSaved('scope', { ...on, from: 'tree' }, offer())).toContain('this tree only');
    });

    it('refused: busy again with Try again, a reader that cannot start, a phone', () => {
        expect(secondReaderRefusal(refused({ code: 'busy', status: 503 }), 'Codex', '').retry).toBe(true);
        expect(secondReaderRefusal(refused({ agentWhy: { why: 'auth', resets: '' } }), 'Codex', '').text).toBe('Codex cannot be chosen now: sign-in expired.');
        expect(secondReaderRefusal(refused({ code: 'app-only', status: 403, errorCode: 'settings.second.raise' }), 'Codex', 'Studio').text).toContain('Studio');
        expect(secondReaderRefusal(refused({ code: 'app-only', status: 403, errorCode: 'settings.second.raise' }), 'Codex', '').text).toContain('the computer with the research');
    });
});

describe('who read an image stays in the page', () => {
    it('only the bridge\'s reading and the screens know it: no output, export nor the data of the tree', () => {
        const users: string[] = [];
        const walk = (dir: string): void => {
            for (const e of readdirSync(dir, { withFileTypes: true })) {
                if (e.isDirectory()) { if (e.name !== '__tests__') walk(join(dir, e.name)); }
                else if (e.name.endsWith('.ts') && /from '[^']*\/(second-reader|second-reader-text|second-reader-view|readers-read|source-readers-ui)\.js'/.test(readFileSync(join(dir, e.name), 'utf-8'))) {
                    users.push(join(dir, e.name).replace(/\\/g, '/').replace(/^src\//, ''));
                }
            }
        };
        walk('src');
        expect(users.sort()).toEqual([
            'readers-read.ts', 'research-link.ts', 'research-runs-write.ts', 'second-reader-text.ts',
            'ui/index.ts', 'ui/research-sync-ui.ts', 'ui/research-tree-settings-ui.ts', 'ui/second-reader-view.ts', 'ui/source-readers-ui.ts',
        ]);
    });
});
