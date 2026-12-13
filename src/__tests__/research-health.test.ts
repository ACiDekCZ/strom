import { describe, it, expect } from 'vitest';
import {
    parseResearchHealthBuiltin, researchHealthRows, healthBuiltinScopeParam, researchSendsHealth, researchRunsHealthAi,
} from '../research-health.js';
import { buildBuiltinReport, sanitizeHealthReports, type BuiltinFacts } from '../tree-health.js';
import { researchStepTarget, healthStepEffect, type HealthStepEffect } from '../ui/tree-health-ui.js';
import type { HealthStep } from '../tree-health.js';

/** The research's part of the tree check (spec 091 §5, §9; `GET /health/builtin`, feature `health`). */

const NOW = new Date('2026-11-28T10:42:00Z');

const facts: BuiltinFacts = {
    persons: 12,
    errors: { errors: 1, warnings: 0, traces: 0 },
    noSource: 2,
    parts: 1,
    backup: { lastAt: '2026-10-01T08:00:00Z', days: 58, unsaved: true },
    ancestors: { n: 2, known: 4, expected: 4 },
    placesUnplaced: 0,
};

const RAW = {
    builtin: {
        at: '2026-11-28T09:40:00Z', head: 'h1',
        check: { ok: false, errors: 1, warnings: 2, unproven: 0 },
        growth: { persons: 4, facts: 12, sources: 3, agentLast: 'never' },
        lines: [{ id: 'G0001', name: 'Předci: Jan Fíšek', state: 'active', tasks: 2, waiting: 1, stuck: true }, { name: 'no id' }],
        queue: { open: 1, parked: 2, empty: false },
        sentOld: [{ id: 'W1' }, { id: 'W2' }], decide: { conflicts: 2, hypotheses: 1, bogus: -4 },
        fixes: [{ id: 'F1', count: 3, paid: true }, { id: 'F2', count: 0 }],
        verify: { waiting: 3 },
        tasksAudit: 1,
        citations: { noPage: 4, noImage: 0 },
        steps: [
            { kind: 'decide', count: 3, action: 'waiting' },
            { kind: 'dance', action: 'open' },
            { kind: 'line-stuck', subject: 'Předci: Jan Fíšek', action: 'work?research=G0001' },
            { kind: 'fix' },
        ],
    },
};

describe('the research\'s built-in part', () => {
    it('features: health sends the rows; health.ai only with health', () => {
        expect(researchSendsHealth(null)).toBe(false);
        expect(researchSendsHealth(['health'])).toBe(true);
        expect(researchRunsHealthAi(['health.ai'])).toBe(false);
        expect(researchRunsHealthAi(['health', 'health.ai'])).toBe(true);
    });

    it('parse: counts summed, malformed parts dropped, unknown steps left out', () => {
        const b = parseResearchHealthBuiltin(RAW)!;
        expect(b.lines.map(l => l.id)).toEqual(['G0001']);
        expect(b.sentOld).toBe(2);
        expect(b.decide).toBe(3);
        expect(b.fixes).toBe(3);
        expect(b.fixesPaid).toBe(true);
        expect(b.growth).toEqual({ persons: 4, facts: 12, sources: 3 });
        expect(b.steps.map(s => s.kind)).toEqual(['decide', 'line-stuck']);
        expect(parseResearchHealthBuiltin({ at: 'never' })).toBeNull();
        expect(parseResearchHealthBuiltin('x')).toBeNull();
        // The object itself, without the `builtin` wrapper.
        expect(parseResearchHealthBuiltin(RAW.builtin)?.at).toBe('2026-11-28T09:40:00Z');
    });

    it('rows in the order of §2; what the research does not send is left out; D3 rows stay the whole tree', () => {
        const rows = researchHealthRows(parseResearchHealthBuiltin(RAW)!);
        expect(rows.map(r => r.id)).toEqual(['confirm', 'waiting', 'lines', 'fixes', 'originals', 'decide', 'consistency', 'growth']);
        expect(rows.find(r => r.id === 'lines')).toEqual({ id: 'lines', state: 'found', n: { lines: 1, stuck: 1, open: 1, parked: 2 }, wholeTree: false });
        expect(rows.filter(r => r.wholeTree).map(r => r.id)).toEqual(['fixes', 'consistency', 'growth']);
        expect(rows.find(r => r.id === 'growth')!.state).toBe('ok');
    });

    it('the scope asked: the tree, a line, a person by the research\'s id; an import not narrowed', () => {
        expect(healthBuiltinScopeParam({ kind: 'tree' })).toBe('tree');
        expect(healthBuiltinScopeParam({ kind: 'line', id: 'G0001' })).toBe('line:G0001');
        expect(healthBuiltinScopeParam({ kind: 'line', id: 'x' })).toBeNull();
        expect(healthBuiltinScopeParam({ kind: 'person', id: 'p1' }, 'P0012')).toBe('person:P0012');
        expect(healthBuiltinScopeParam({ kind: 'person', id: 'p1' }, null)).toBeNull();
        expect(healthBuiltinScopeParam({ kind: 'import' })).toBeNull();
    });

    it('a report with the research: its rows kept, its steps ordered among the app\'s (K6.10)', () => {
        const r = buildBuiltinReport(facts, { kind: 'tree' }, NOW, 'hr', parseResearchHealthBuiltin(RAW));
        expect(r.research?.rows.length).toBe(8);
        expect(r.steps.map(s => s.kind)).toEqual(['backup', 'line-stuck', 'decide', 'errors', 'noSource']);
        expect(r.steps.find(s => s.kind === 'line-stuck')).toEqual({ kind: 'line-stuck', count: 1, action: 'work?research=G0001', subject: 'Předci: Jan Fíšek' });
        // Stored and read again: the rows and the steps with their actions stay.
        const back = sanitizeHealthReports([JSON.parse(JSON.stringify(r))])![0];
        expect(back.research).toEqual(r.research);
        expect(back.steps).toEqual(r.steps);
        // A research step without its action is dropped.
        const bad = sanitizeHealthReports([{ ...r, steps: [{ kind: 'decide', count: 1 }] }])![0];
        expect(bad.steps).toEqual([]);
    });

    it('a step\'s place: the app\'s windows, the line\'s conversation, the research\'s terminal', () => {
        expect(researchStepTarget('verify-line:G0001').app).toBe('verify');
        expect(researchStepTarget('waiting?research=G0001')).toEqual({ link: null, params: { research: 'G0001' }, app: 'waiting' });
        expect(researchStepTarget('fixes?id=F1').app).toBe('fixes');
        expect(researchStepTarget('materials').app).toBe('materials');
        expect(researchStepTarget('direction-new').app).toBe('new-line');
        expect(researchStepTarget('work?research=G0001').link).toBe('chat');
        expect(researchStepTarget('work').link).toBe('open');
        expect(researchStepTarget('something-new').link).toBe('open');
        expect(researchStepTarget('').link).toBeNull();
    });

    it('what a step\'s button makes elsewhere (spec 184 §7): the data changed, an agent\'s work, else nothing', () => {
        const effect = (kind: HealthStep['kind'], action?: string): HealthStepEffect => healthStepEffect(kind, researchStepTarget(action).link);
        // The built-in steps: Places and Split into families change the data; the rest show, open or save a file.
        expect(effect('places')).toBe('data');
        expect(effect('parts')).toBe('data');
        expect(effect('errors')).toBe('none');
        expect(effect('noSource')).toBe('none');
        expect(effect('ancestors')).toBe('none');
        expect(effect('backup')).toBe('none');
        // The research's steps: Run the fix changes the data; a line's work is its agent's (AI + terminal marks say it).
        expect(effect('fix', 'fixes?id=F1')).toBe('data');
        expect(effect('line-stuck', 'work?research=G0001')).toBe('agent');
        expect(effect('line-stuck', 'waiting?research=G0001')).toBe('none');
        expect(effect('sent-old', 'waiting')).toBe('none');
        expect(effect('decide', 'decide')).toBe('none');
        expect(effect('queue-empty', 'work')).toBe('none');
        expect(effect('queue-empty', 'work?research=G0002')).toBe('agent');
        expect(effect('verify-line', 'verify-line:G0001')).toBe('none');
        expect(effect('edge', 'direction-new')).toBe('none');
        expect(effect('material', 'materials')).toBe('none');
        expect(effect('check', 'open')).toBe('none');
        expect(effect('check', 'research')).toBe('none');
        // A task in the queue comes from Accept and the run after the current task, never from a step.
        const kinds: HealthStep['kind'][] = ['backup', 'errors', 'noSource', 'ancestors', 'places', 'parts',
            'line-stuck', 'sent-old', 'decide', 'queue-empty', 'fix', 'verify-line', 'edge', 'material', 'check'];
        for (const k of kinds) expect(effect(k, 'open')).not.toBe('task');
    });
});
