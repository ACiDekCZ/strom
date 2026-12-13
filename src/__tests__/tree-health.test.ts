import { describe, it, expect } from 'vitest';
import {
    buildBuiltinReport, healthScopePeople, healthScopeRoot, healthSteps, healthSummary, compareReports, sameScope, healthSourcesFor,
    sanitizeHealthReports, keepHealthReports, healthReportId, HEALTH_BACKUP_DAYS, HEALTH_REPORTS_MAX, HEALTH_REPORTS_PER_SCOPE,
    pickMenuReport, hasUnreadAi, activeAi, healthMenuSignal, newestScopeReport, healthAiPatch, olderHealthReport, rebuildHealthReport, healthStepOwn,
    type BuiltinFacts, type HealthReport, type HealthScope,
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

    it('only leads: no "items to review", the clean sentence (spec 184 K0.2)', () => {
        const r = buildBuiltinReport(clean({ errors: { errors: 0, warnings: 0, traces: 1 } }), { kind: 'tree' }, NOW);
        expect(r.steps).toEqual([]);
        expect(healthSummary(r)).toEqual({ kind: 'clean', steps: 0 });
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
        // A person's report also counts the places of its own facts (spec 184 §6).
        expect(healthSourcesFor({ kind: 'person', id: 'p' }).filter(s => s.narrows).map(s => s.id))
            .toEqual(['errors', 'evidence', 'ancestors', 'places']);
        expect(healthSourcesFor({ kind: 'line', id: 'G1' }).filter(s => s.narrows).map(s => s.id))
            .toEqual(['errors', 'evidence', 'ancestors']);
    });
});

describe('kept reports', () => {
    it('the new one first, then the one before; a third of the same scope is dropped', () => {
        const a = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'a');
        const b = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'b');
        const c = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'c');
        expect(keepHealthReports(undefined, a).map(r => r.id)).toEqual(['a']);
        expect(keepHealthReports([a], b).map(r => r.id)).toEqual(['b', 'a']);
        expect(keepHealthReports([b, a], c).map(r => r.id)).toEqual(['c', 'b']);
        // The same report again (stored twice) is kept once, in its place.
        expect(keepHealthReports([c, b], c).map(r => r.id)).toEqual(['c', 'b']);
        expect(keepHealthReports([c, b], { ...b, ai: ['G'] }).map(r => `${r.id}${r.ai.join('')}`)).toEqual(['c', 'bG']);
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

    it('spec 184 §3 (D1): two of each scope, twenty in all, the oldest unprotected dropped', () => {
        expect([HEALTH_REPORTS_MAX, HEALTH_REPORTS_PER_SCOPE]).toEqual([20, 2]);
        const at = (i: number) => new Date(NOW.getTime() - i * 60_000);
        const mk = (id: string, scope: HealthScope, i: number, over: Partial<HealthReport> = {}): HealthReport =>
            ({ ...buildBuiltinReport(clean(), scope, at(i), id), ...over });
        // A person's report stays beside two checks of the tree (it did not count against them).
        let list: HealthReport[] = [];
        list = keepHealthReports(list, mk('p1', { kind: 'person', id: 'a' }, 9));
        list = keepHealthReports(list, mk('t1', { kind: 'tree' }, 8));
        list = keepHealthReports(list, mk('t2', { kind: 'tree' }, 7));
        list = keepHealthReports(list, mk('t3', { kind: 'tree' }, 6));
        expect(list.map(r => r.id)).toEqual(['t3', 't2', 'p1']);
        // 25 people checked: 20 kept, the newest.
        let many: HealthReport[] = [];
        for (let i = 0; i < 25; i++) many = keepHealthReports(many, mk(`p${i}`, { kind: 'person', id: `x${i}` }, 100 - i));
        expect(many).toHaveLength(20);
        expect(many[0].id).toBe('p24');
        expect(many[19].id).toBe('p5');
        // A report with a protected AI run (running, unread, undecided) is not dropped: the list grows over 20 only by it.
        const guarded: HealthReport[] = [];
        guarded.push(mk('old-run', { kind: 'person', id: 'g' }, 500, { aiRun: 'C0001', aiState: 'running' }));
        for (let i = 0; i < 20; i++) guarded.unshift(mk(`n${i}`, { kind: 'person', id: `n${i}` }, 400 - i));
        const kept = keepHealthReports(guarded.slice(1), guarded[0]);
        expect(kept.map(r => r.id)).toContain('old-run');
        expect(kept).toHaveLength(20);
        expect(kept.map(r => r.id)).not.toContain('n0');
        // A third report of one scope with findings not decided stays too.
        const scoped = [mk('s3', { kind: 'tree' }, 1), mk('s2', { kind: 'tree' }, 2), mk('s1', { kind: 'tree' }, 3, { aiRun: 'C0002', aiState: 'done', aiOpen: 3, aiNew: 0 })];
        expect(keepHealthReports(scoped.slice(1), scoped[0]).map(r => r.id)).toEqual(['s3', 's2', 's1']);
        expect(keepHealthReports(scoped.slice(1), scoped[0]).length).toBe(3);
        const plain = [mk('s3', { kind: 'tree' }, 1), mk('s2', { kind: 'tree' }, 2), mk('s1', { kind: 'tree' }, 3)];
        expect(keepHealthReports(plain.slice(1), plain[0]).map(r => r.id)).toEqual(['s3', 's2']);
    });

    it('sanitize: the fields of spec 184 kept only with their type; records without them as they were', () => {
        const good = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'g');
        const old = JSON.parse(JSON.stringify(good));
        expect(sanitizeHealthReports([old])![0]).toEqual(good);
        const [ok] = sanitizeHealthReports([{
            ...good, aiRun: 'C0012', readAt: '2026-12-13T10:00:00Z', aiState: 'done', aiOpen: 4, aiNew: 2,
            rebuiltAt: '2026-12-13T11:00:00Z', treeSteps: 3,
        }])!;
        expect(ok).toMatchObject({ readAt: '2026-12-13T10:00:00Z', aiState: 'done', aiOpen: 4, aiNew: 2, rebuiltAt: '2026-12-13T11:00:00Z', treeSteps: 3 });
        const [bad] = sanitizeHealthReports([{
            ...good, readAt: 'yesterday', aiState: 'dancing', aiOpen: -1, aiNew: '2', rebuiltAt: 5, treeSteps: null,
        }])!;
        for (const k of ['readAt', 'aiState', 'aiOpen', 'aiNew', 'rebuiltAt', 'treeSteps']) expect(bad).not.toHaveProperty(k);
        // Twenty-one of one scope: two kept.
        const raw = Array.from({ length: 21 }, (_, i) => ({ ...good, id: `g${i}` }));
        expect(sanitizeHealthReports(raw)!.map(r => r.id)).toEqual(['g0', 'g1']);
    });

    it('D2 pickMenuReport: unread AI findings first, then the whole tree, then the newest', () => {
        const mk = (id: string, scope: HealthScope, min: number, over: Partial<HealthReport> = {}): HealthReport =>
            ({ ...buildBuiltinReport(clean(), scope, new Date(NOW.getTime() - min * 60_000), id), ...over });
        const person = mk('person', { kind: 'person', id: 'a' }, 1);
        const tree = mk('tree', { kind: 'tree' }, 5);
        const unread = mk('unread', { kind: 'line', id: 'G1' }, 9, { aiRun: 'C0003', aiState: 'done', aiNew: 5, aiOpen: 5 });
        expect(pickMenuReport([])).toBeNull();
        expect(pickMenuReport(undefined)).toBeNull();
        expect(pickMenuReport([person])!.id).toBe('person');
        expect(pickMenuReport([person, tree])!.id).toBe('tree');
        expect(pickMenuReport([person, tree, unread])!.id).toBe('unread');
        // Read (aiNew 0) or still running: no longer first.
        expect(pickMenuReport([person, tree, { ...unread, aiNew: 0, readAt: NOW.toISOString() }])!.id).toBe('tree');
        expect(pickMenuReport([person, tree, { ...unread, aiState: 'running', aiNew: 0 }])!.id).toBe('tree');
        expect(hasUnreadAi(unread)).toBe(true);
        expect(activeAi({ aiState: 'queued' })).toBe(true);
        expect(activeAi({ aiState: 'running' })).toBe(true);
        expect(activeAi({ aiState: 'done' })).toBe(false);
        expect(activeAi({})).toBe(false);
    });

    it('spec 184 §2: the menu\'s signal (unread AI reports counted, one waiting or running) and a scope\'s newest report', () => {
        const mk = (id: string, scope: HealthScope, min: number, over: Partial<HealthReport> = {}): HealthReport =>
            ({ ...buildBuiltinReport(clean(), scope, new Date(NOW.getTime() - min * 60_000), id), ...over });
        const old = mk('old', { kind: 'person', id: 'a' }, 30);
        const fresh = mk('fresh', { kind: 'person', id: 'a' }, 2);
        const other = mk('other', { kind: 'person', id: 'b' }, 1);
        const line = mk('line', { kind: 'line', id: 'G1' }, 5, { aiRun: 'C1', aiState: 'done', aiNew: 2 });
        const running = mk('run', { kind: 'tree' }, 7, { aiRun: 'C2', aiState: 'running' });
        expect(healthMenuSignal(undefined)).toEqual({ unread: 0, running: false });
        expect(healthMenuSignal([old, fresh])).toEqual({ unread: 0, running: false });
        expect(healthMenuSignal([old, line, running])).toEqual({ unread: 1, running: true });
        expect(healthMenuSignal([{ ...line, aiNew: 0, readAt: NOW.toISOString() }])).toEqual({ unread: 0, running: false });
        // Not the list's order: the newest of that very scope.
        expect(newestScopeReport([fresh, old, other], { kind: 'person', id: 'a' })!.id).toBe('fresh');
        expect(newestScopeReport([old, fresh], { kind: 'person', id: 'a' })!.id).toBe('fresh');
        expect(newestScopeReport([old, fresh, line], { kind: 'line', id: 'G1' })!.id).toBe('line');
        expect(newestScopeReport([old], { kind: 'person', id: 'c' })).toBeNull();
        expect(newestScopeReport(undefined, { kind: 'tree' })).toBeNull();
    });

    it('the AI run\'s state in the report: stored only on a change, unread from its end until read', () => {
        const r = buildBuiltinReport(clean(), { kind: 'tree' }, NOW, 'r');
        const run = (state: string, n: number) => ({ state, counts: { new: n } });
        expect(healthAiPatch(r, run('built', 0))).toBeNull();
        const q = { ...r, ...healthAiPatch(r, run('queued', 0))! };
        expect(q).toMatchObject({ aiState: 'queued', aiOpen: 0 });
        expect(healthAiPatch(q, run('queued', 0))).toBeNull();
        const done = { ...q, readAt: '2026-11-28T09:00:00Z' };
        const patch = healthAiPatch(done, run('done', 5))!;
        expect(patch).toMatchObject({ aiState: 'done', aiOpen: 5, aiNew: 5 });
        // A read from before the end does not count.
        expect('readAt' in patch && patch.readAt === undefined).toBe(true);
        const read = { ...done, ...patch, aiNew: 0, readAt: NOW.toISOString() };
        expect(hasUnreadAi(read)).toBe(false);
        // Decided later: the open findings follow, what was read stays read.
        expect(healthAiPatch(read, run('done', 3))).toEqual({ aiOpen: 3 });
        expect(healthAiPatch({ ...read, aiNew: 5 }, run('done', 3))).toEqual({ aiOpen: 3, aiNew: 3 });
    });

    it('older only beside a newer report of the same scope', () => {
        const mk = (id: string, scope: HealthScope, min: number): HealthReport =>
            buildBuiltinReport(clean(), scope, new Date(NOW.getTime() - min * 60_000), id);
        const person = mk('p', { kind: 'person', id: 'a' }, 10);
        const tree = mk('t', { kind: 'tree' }, 1);
        const person2 = mk('p2', { kind: 'person', id: 'a' }, 0);
        expect(olderHealthReport([tree, person], person)).toBe(false);
        expect(olderHealthReport([person2, tree, person], person)).toBe(true);
        expect(olderHealthReport([person2, tree, person], tree)).toBe(false);
    });

    it('§10 rebuild: the built-in part counted anew, the id, time, AI run and research steps kept', () => {
        const before: HealthReport = {
            ...buildBuiltinReport(clean({ errors: { errors: 1, warnings: 0, traces: 0 } }), { kind: 'tree' }, NOW, 'keep'),
            ai: ['G'], aiRun: 'C0009', aiState: 'done', aiOpen: 2,
        };
        before.steps.push({ kind: 'fix', count: 3, action: 'fixes' });
        const later = new Date(NOW.getTime() + 3600_000);
        const r = rebuildHealthReport(before, clean({ errors: { errors: 2, warnings: 7, traces: 11 }, noSource: 4 }), later);
        expect(r).toMatchObject({ id: 'keep', at: NOW.toISOString(), ai: ['G'], aiRun: 'C0009', aiState: 'done', aiOpen: 2, rebuiltAt: later.toISOString() });
        expect(r.errors).toEqual({ errors: 2, warnings: 7, traces: 11 });
        expect(kinds(r)).toEqual(['errors', 'fix', 'noSource']);
    });

    it('a report id: the time and a random part', () => {
        expect(healthReportId(NOW, () => 0)).toBe(`hr-${NOW.getTime().toString(36)}-0000`);
        expect(healthReportId(NOW, () => 0.5)).not.toBe(healthReportId(NOW, () => 0.25));
    });

    it('healthSteps reads the rows as they are (a stored report keeps its steps)', () => {
        const r = buildBuiltinReport(clean({ parts: 2 }), { kind: 'tree' }, NOW);
        expect(healthSteps(r)).toEqual({ steps: r.steps, treeSteps: 0 });
    });

    it('spec 184 §6: a person\'s report keeps its own steps, the whole tree\'s only counted', () => {
        const facts = clean({
            errors: { errors: 1, warnings: 0, traces: 0 }, noSource: 1, parts: 3, placesUnplaced: 2,
            backup: { lastAt: null, days: 45, unsaved: true }, ancestors: { n: 1, known: 1, expected: 2 },
        });
        const research = [
            { kind: 'queue-empty' as const, action: 'work' }, { kind: 'fix' as const, count: 66, action: 'fixes' },
            { kind: 'line-stuck' as const, subject: 'Lhoták', action: 'work?research=G1' },
        ];
        const tree = buildBuiltinReport(facts, { kind: 'tree' }, NOW);
        const all = healthSteps(tree, research, { kind: 'tree' });
        expect(all.treeSteps).toBe(0);
        const person = healthSteps(tree, research, { kind: 'person', id: 'p1' });
        expect(person.steps.map(s => s.kind)).toEqual(['errors', 'noSource', 'ancestors', 'places']);
        expect(person.treeSteps).toBe(all.steps.length - 4);
        expect(person.treeSteps).toBeGreaterThan(0);
        // A line: its own standing, another line's is the tree's.
        const line = healthSteps(tree, research, { kind: 'line', id: 'G1' });
        expect(line.steps.map(s => s.kind)).toEqual(['line-stuck', 'errors', 'noSource', 'ancestors']);
        expect(healthStepOwn({ kind: 'line', id: 'G2' }, research[2])).toBe(false);
        // Built for a person, the report keeps the count.
        const built = buildBuiltinReport(facts, { kind: 'person', id: 'p1' }, NOW);
        expect(built.steps.map(s => s.kind)).not.toContain('parts');
        expect(built.steps.map(s => s.kind)).not.toContain('backup');
        expect(built.treeSteps).toBe(2);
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
