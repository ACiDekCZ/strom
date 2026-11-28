import { describe, it, expect } from 'vitest';
import {
    buildBuiltinReport, healthScopePeople, healthScopeRoot, healthSteps, healthSummary, compareReports, sameScope, healthSourcesFor,
    sanitizeHealthReports, keepHealthReports, healthReportId, HEALTH_BACKUP_DAYS,
    type BuiltinFacts, type HealthReport,
} from '../tree-health.js';
import type { StromData } from '../types.js';

/** The tree check's report as data (spec 091, the built-in part). */

const NOW = new Date('2026-11-28T10:42:00Z');

const clean = (over: Partial<BuiltinFacts> = {}): BuiltinFacts => ({
    persons: 12,
    errors: { errors: 0, warnings: 0, traces: 0 },
    noSource: 0,
    parts: 1,
    backup: { lastAt: '2026-11-20T08:00:00Z', days: 8, unsaved: true },
    ancestors: { n: 2, known: 4, expected: 4 },
    placesUnplaced: 0,
    ...over,
});

const kinds = (r: HealthReport): string[] => r.steps.map(s => s.kind);

describe('buildBuiltinReport', () => {
    it('a clean tree: every row all right, no step, the clean sentence', () => {
        const r = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'hr-1');
        expect(r.id).toBe('hr-1');
        expect(r.at).toBe(NOW.toISOString());
        expect(r.ai).toEqual([]);
        expect(r.sources.map(s => s.id)).toEqual(['errors', 'evidence', 'structure', 'safety', 'ancestors', 'places']);
        expect(r.sources.every(s => s.state === 'ok')).toBe(true);
        expect(r.steps).toEqual([]);
        expect(healthSummary(r)).toEqual({ kind: 'clean', steps: 0 });
    });

    it('the steps in the order of K6.10: the backup first, then the errors, sources, ancestors, places, parts', () => {
        const r = buildBuiltinReport(clean({
            errors: { errors: 2, warnings: 1, traces: 3 },
            noSource: 5, parts: 3, placesUnplaced: 4,
            backup: { lastAt: null, days: 45, unsaved: true },
            ancestors: { n: 3, known: 5, expected: 8 },
        }), { kind: 'tree' }, NOW);
        expect(kinds(r)).toEqual(['backup', 'errors', 'noSource', 'ancestors', 'places', 'parts']);
        expect(r.steps.find(s => s.kind === 'errors')!.count).toBe(2);
        expect(r.steps.find(s => s.kind === 'ancestors')).toEqual({ kind: 'ancestors', count: 3, of: 8, n: 3 });
        expect(r.steps.find(s => s.kind === 'backup')!.n).toBe(45);
        expect(r.sources.find(s => s.id === 'safety')).toEqual({ id: 'safety', state: 'found', n: 45 });
        expect(healthSummary(r)).toEqual({ kind: 'steps', steps: 6 });
    });

    it('only warnings and leads: no step, the sentence says the data issues wait', () => {
        const r = buildBuiltinReport(clean({ errors: { errors: 0, warnings: 1, traces: 2 } }), { kind: 'tree' }, NOW);
        expect(r.sources[0]).toEqual({ id: 'errors', state: 'found', count: 3 });
        expect(r.steps).toEqual([]);
        expect(healthSummary(r)).toEqual({ kind: 'checkOnly', steps: 0 });
    });

    it('the backup step (N1) from 30 days and only with changes not in a file', () => {
        const at = (days: number, unsaved: boolean) => kinds(buildBuiltinReport(
            clean({ backup: { lastAt: '2026-10-01T00:00:00Z', days, unsaved } }), { kind: 'tree' }, NOW));
        expect(HEALTH_BACKUP_DAYS).toBe(30);
        expect(at(29, true)).toEqual([]);
        expect(at(30, true)).toEqual(['backup']);
        expect(at(90, false)).toEqual([]);
        const r = buildBuiltinReport(clean({ backup: { lastAt: '2026-10-01T00:00:00Z', days: 58, unsaved: true } }), { kind: 'tree' }, NOW);
        expect(r.sources.find(s => s.id === 'safety')!.at).toBe('2026-10-01T00:00:00Z');
    });

    it('not known here (read-only, no person chosen): the rows say unknown, no step', () => {
        const r = buildBuiltinReport(clean({ backup: null, ancestors: null }), { kind: 'tree' }, NOW);
        expect(r.sources.find(s => s.id === 'safety')!.state).toBe('unknown');
        expect(r.sources.find(s => s.id === 'ancestors')!.state).toBe('unknown');
        expect(r.steps).toEqual([]);
    });

    it('a gap beyond the great-grandparents is a row, not a step', () => {
        const r = buildBuiltinReport(clean({ ancestors: { n: 4, known: 10, expected: 16 } }), { kind: 'tree' }, NOW);
        expect(r.sources.find(s => s.id === 'ancestors')!.state).toBe('found');
        expect(kinds(r)).toEqual([]);
    });
});

describe('compareReports and scopes', () => {
    it('what changed since the last check: the counts and the steps new and gone', () => {
        const before = buildBuiltinReport(clean({ errors: { errors: 2, warnings: 1, traces: 0 }, placesUnplaced: 3 }), { kind: 'tree' }, NOW);
        const now = buildBuiltinReport(clean({ errors: { errors: 0, warnings: 1, traces: 2 }, noSource: 4 }), { kind: 'tree' }, NOW);
        const c = compareReports(before, now);
        expect([c.errors, c.warnings, c.traces]).toEqual([-2, 0, 2]);
        expect(c.newSteps.map(s => s.kind)).toEqual(['noSource']);
        expect(c.goneSteps.map(s => s.kind)).toEqual(['errors', 'places']);
    });

    it('sameScope: a line or a person by its id, the rest by kind', () => {
        expect(sameScope({ kind: 'tree' }, { kind: 'tree' })).toBe(true);
        expect(sameScope({ kind: 'person', id: 'a' }, { kind: 'person', id: 'b' })).toBe(false);
        expect(sameScope({ kind: 'line', id: 'G1' }, { kind: 'line', id: 'G1' })).toBe(true);
        expect(sameScope({ kind: 'import', importId: 'x' }, { kind: 'import' })).toBe(true);
        expect(sameScope({ kind: 'tree' }, { kind: 'import' })).toBe(false);
    });

    it('D3: a narrower scope narrows the data issues, the evidence and the ancestors; the rest stays the whole tree', () => {
        expect(healthSourcesFor({ kind: 'tree' }).every(s => !s.narrows)).toBe(true);
        expect(healthSourcesFor({ kind: 'person', id: 'p' }).filter(s => s.narrows).map(s => s.id))
            .toEqual(['errors', 'evidence', 'ancestors']);
    });
});

describe('kept reports', () => {
    it('the new one first, then the one before; a third is dropped', () => {
        const a = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'a');
        const b = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'b');
        const c = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'c');
        expect(keepHealthReports(undefined, a).map(r => r.id)).toEqual(['a']);
        expect(keepHealthReports([a], b).map(r => r.id)).toEqual(['b', 'a']);
        expect(keepHealthReports([b, a], c).map(r => r.id)).toEqual(['c', 'b']);
        // The same report again (stored twice) is kept once.
        expect(keepHealthReports([c, b], c).map(r => r.id)).toEqual(['c', 'b']);
    });

    it('sanitize: malformed entries dropped, at most two kept, unknown rows and steps left out', () => {
        const good = buildBuiltinReport(clean({ noSource: 2 }), { kind: 'tree' }, NOW, 'g');
        const raw = [
            null, 'x', { ...good, at: 'never' }, { ...good, scope: { kind: 'galaxy' } },
            { ...good, errors: { errors: -1, warnings: 0, traces: 0 } },
            { ...good, sources: [...good.sources, { id: 'mystery', state: 'ok' }], steps: [...good.steps, { kind: 'dance', count: 1 }] },
            { ...good, id: 'g2', ai: ['A', 3] },
            { ...good, id: 'g3' },
        ];
        const out = sanitizeHealthReports(raw)!;
        expect(out.map(r => r.id)).toEqual(['g', 'g2']);
        expect(out[0].sources).toHaveLength(6);
        expect(out[0].steps.map(s => s.kind)).toEqual(['noSource']);
        expect(out[1].ai).toEqual(['A']);
        expect(sanitizeHealthReports([])).toBeUndefined();
        expect(sanitizeHealthReports({})).toBeUndefined();
    });

    it('sanitize: the AI run of a report (spec 091 §3) kept only as a research report id', () => {
        const good = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'g');
        const out = sanitizeHealthReports([{ ...good, ai: ['G'], aiRun: 'C0012' }, { ...good, id: 'h', aiRun: '../x' }])!;
        expect(out[0].aiRun).toBe('C0012');
        expect(out[1]).not.toHaveProperty('aiRun');
    });

    it('a report id: the time and a random part', () => {
        expect(healthReportId(NOW, () => 0)).toBe(`hr-${NOW.getTime().toString(36)}-0000`);
        expect(healthReportId(NOW, () => 0.5)).not.toBe(healthReportId(NOW, () => 0.25));
    });

    it('healthSteps reads the rows as they are (a stored report keeps its steps)', () => {
        const r = buildBuiltinReport(clean({ parts: 2 }), { kind: 'tree' }, NOW);
        expect(healthSteps(r)).toEqual(r.steps);
    });
});

describe('a scope\'s people and the person whose ancestors it counts (spec 091 D1, N3)', () => {
    const p = (id: string, extra: Record<string, unknown> = {}) => ({
        id, firstName: id, lastName: 'Lhoták', gender: 'male', isPlaceholder: false, parentIds: [], childIds: [], partnerships: [], ...extra,
    });
    const data = {
        persons: {
            a: p('a'), b: p('b', { importId: 'I2' }), c: p('c', { importId: 'I2' }), d: p('d', { importId: 'I1' }),
            x: p('x', { importId: 'I2', isPlaceholder: true }),
        },
    } as unknown as Pick<StromData, 'persons'>;

    it('an import\'s report without its people covers the people its file brought', () => {
        expect([...healthScopePeople({ kind: 'import', importId: 'I2' }, data)!].sort()).toEqual(['b', 'c']);
        expect([...healthScopePeople({ kind: 'import', importId: 'I1' }, data)!]).toEqual(['d']);
    });

    it('people given win; a file without a record, or one whose people are gone, covers the whole tree', () => {
        expect([...healthScopePeople({ kind: 'import', merge: true, personIds: ['a'] }, data)!]).toEqual(['a']);
        expect(healthScopePeople({ kind: 'import' }, data)).toBeNull();
        expect(healthScopePeople({ kind: 'import', importId: 'I9' }, data)).toBeNull();
        expect(healthScopePeople({ kind: 'tree' }, data)).toBeNull();
        expect([...healthScopePeople({ kind: 'person', id: 'c' }, data)!]).toEqual(['c']);
    });

    it('ancestors counted from the person checked or the line\'s start person, else the tree\'s own', () => {
        expect(healthScopeRoot({ kind: 'person', id: 'c' }, data)).toBe('c');
        expect(healthScopeRoot({ kind: 'line', id: 'G3', personIds: ['d', 'a'] }, data)).toBe('d');
        expect(healthScopeRoot({ kind: 'line', id: 'G3' }, data)).toBeNull();
        expect(healthScopeRoot({ kind: 'person', id: 'x' }, data)).toBeNull();
        expect(healthScopeRoot({ kind: 'person', id: 'gone' }, data)).toBeNull();
        expect(healthScopeRoot({ kind: 'tree' }, data)).toBeNull();
        expect(healthScopeRoot({ kind: 'import', importId: 'I2' }, data)).toBeNull();
    });
});
