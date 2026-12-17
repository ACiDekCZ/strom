import { describe, it, expect, vi, afterEach } from 'vitest';
import {
    AUDIT_TYPES, HEALTH_AI_CATALOG, healthAiOffered, healthAiRecommended, healthAiPickOf, saidText,
    parseHealthRunInfo, parseHealthFinding, parseHealthStatus, parseHealthEstimate, healthRunScopeOf, sameRunScope,
    lastDoneRun, newestAiRun, runInProgress, findingsByType, filterFindings, orderedSteps, researchDecidesAudit,
    postHealthRun, postHealthDry, postAuditDecide, postHealthStop, decideAudit, auditExpectRev, forgetAuditRevs,
    healthRefusalText, aiOrderPlacesSteps, activeRun, startedRunOf, healthWhenOffer, healthWhenDefault, healthStartMark, healthWaitMinutes,
    HEALTH_WRITE_TIMEOUT_MS, HEALTH_BUSY_RETRIES, askHealthRun, healthAskBusy, researchAcceptsNext, readAcceptQueue, writeAcceptQueue,
    type HealthRunInfo, type HealthFinding,
} from '../research-health-ai.js';
import { strings, setLanguage } from '../strings.js';
import { healthDay } from '../tree-health.js';

const run = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id, at: '2026-11-28T09:10:00Z', scope: { kind: 'tree' }, ai: ['G', 'A'], state: 'done',
    counts: { new: 2, accepted: 1, dismissed: 0 }, lang: 'cs', ...extra,
});
const finding = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    id, type: id[0], code: 'story.unbacked', severity: 'warning', records: ['P0012', 'bad'],
    what: { cs: 'Příběh bez faktu' }, fix: { cs: 'Doplnit fakt' }, proof: [{ id: 'S0003', quote: 'pokřtěn 1871' }, { nope: 1 }],
    lang: 'cs', state: 'new', run: 'C0002', ...extra,
});

describe('the catalogue (spec 091 §2)', () => {
    it('offers twelve checks; Houses only with houses; the demanding four not recommended', () => {
        expect(HEALTH_AI_CATALOG.map(e => e.code)).toEqual([...AUDIT_TYPES]);
        expect(healthAiOffered(false).map(e => e.code)).not.toContain('L');
        expect(healthAiOffered(true).map(e => e.code)).toContain('L');
        expect(healthAiRecommended(false)).toEqual(['G', 'A', 'B', 'C', 'D', 'H', 'I']);
        expect(healthAiRecommended(true)).toEqual(['G', 'A', 'B', 'C', 'D', 'H', 'I', 'L']);
        for (const c of ['E', 'F', 'J', 'K']) expect(HEALTH_AI_CATALOG.find(e => e.code === c)).toMatchObject({ heavy: true, recommended: false });
    });

    it('reads a remembered pick, kept to what is offered; unreadable or absent: none (spec 184 K0.7, nothing ticked at first)', () => {
        expect(healthAiPickOf('["E","L","Z"]', false)).toEqual(['E']);
        expect(healthAiPickOf('["E","L"]', true)).toEqual(['L', 'E']);
        expect(healthAiPickOf('[]', false)).toEqual([]);
        expect(healthAiPickOf('{oops', false)).toEqual([]);
        expect(healthAiPickOf(null, false)).toEqual([]);
    });

    it('decides findings only with audit.decide', () => {
        expect(researchDecidesAudit(['health', 'health.ai'])).toBe(false);
        expect(researchDecidesAudit(['health', 'health.ai', 'audit.decide'])).toBe(true);
        expect(researchDecidesAudit(null)).toBe(false);
    });
});

describe('what the research said', () => {
    it('the app\'s language when given, else the research\'s own (never translated)', () => {
        expect(saidText({ en: 'A', cs: 'B' }, 'cs')).toBe('B');
        expect(saidText({ cs: 'B' }, 'de')).toBe('B');
        expect(saidText(undefined, 'en')).toBe('');
    });
});

describe('parsing the research\'s answers (research 1.38.0)', () => {
    it('a run: unknown letters and a malformed order dropped, counts defaulted; a bad one null', () => {
        const r = parseHealthRunInfo(run('C0002', { ai: ['G', 'Z', 'A'], counts: { new: -1 }, order: [{ kind: 'decide', why: { cs: 'Nejdřív' } }, { kind: 'x' }], task: 'T0400', done: 3.7, total: 7 }))!;
        expect(r.ai).toEqual(['G', 'A']);
        expect(r.counts).toEqual({ new: 0, accepted: 0, dismissed: 0 });
        expect(r.order).toEqual([{ kind: 'decide', why: { cs: 'Nejdřív' } }]);
        expect(r).toMatchObject({ task: 'T0400', done: 3, total: 7 });
        expect(parseHealthRunInfo(run('X1'))).toBeNull();
        expect(parseHealthRunInfo(run('C0002', { state: 'dancing' }))).toBeNull();
        expect(parseHealthRunInfo(run('C0002', { at: 'never' }))).toBeNull();
        expect(parseHealthRunInfo(run('C0002', { scope: { kind: 'galaxy' } }))).toBeNull();
    });

    it('a finding: its records and evidence kept to valid ones; its letter must match the type', () => {
        const f = parseHealthFinding(finding('A-000000a1', { task: 'T0501', taskStarted: true, suggestOnly: true, estimate: { minutes: [5, 10] } }))!;
        expect(f.records).toEqual(['P0012']);
        expect(f.proof).toEqual([{ id: 'S0003', quote: 'pokřtěn 1871' }]);
        expect(f).toMatchObject({ type: 'A', state: 'new', task: 'T0501', taskStarted: true, suggestOnly: true, estimate: { minutes: [5, 10] } });
        expect(parseHealthFinding(finding('A-000000a1', { severity: 'loud', state: 'maybe' }))).toMatchObject({ severity: 'info', state: 'new' });
        expect(parseHealthFinding(finding('A-000000a1', { type: 'B' }))).toBeNull();
        expect(parseHealthFinding(finding('A-1'))).toBeNull();
        expect(parseHealthFinding(finding('A-000000a1', { what: 'plain' }))).toBeNull();
        // taskStarted without a task means nothing.
        expect(parseHealthFinding(finding('A-000000a1', { taskStarted: true }))).not.toHaveProperty('taskStarted');
    });

    it('the status\'s health and an estimate with its minutes by type', () => {
        expect(parseHealthStatus({ rev: 'r3', last: run('C0002'), before: 2, left: 74.6 })).toMatchObject({ rev: 'r3', before: 2, left: 75, last: { id: 'C0002' } });
        expect(parseHealthStatus({ last: run('C0002') })).toBeNull();
        const e = parseHealthEstimate({ total: { minutes: [12, 25], sessions: 1, usd: 0.4 }, byType: { G: { minutes: [3, 6] }, Z: { minutes: [1, 2] }, A: {} }, people: 40, large: true })!;
        expect(e).toEqual({ minutes: [12, 25], sessions: 1, usd: 0.4, people: 40, large: true, byType: { G: [3, 6] } });
        expect(parseHealthEstimate({ total: {} })).toBeNull();
    });
});

describe('scopes, runs and findings', () => {
    const runs = (['C0005', 'C0004', 'C0003'] as const).map((id, i) => parseHealthRunInfo(run(id, {
        state: ['running', 'done', 'done'][i], ...(i === 2 ? { scope: { kind: 'line', id: 'G0001' } } : {}),
    }))!) as HealthRunInfo[];

    it('the research\'s scope of the app\'s; an import is not one it checks', () => {
        expect(healthRunScopeOf({ kind: 'tree' })).toEqual({ kind: 'tree' });
        expect(healthRunScopeOf({ kind: 'line', id: 'G0001' })).toEqual({ kind: 'line', id: 'G0001' });
        expect(healthRunScopeOf({ kind: 'person', id: 'p1' }, 'P0012')).toEqual({ kind: 'person', id: 'P0012' });
        expect(healthRunScopeOf({ kind: 'person', id: 'p1' }, null)).toBeNull();
        expect(healthRunScopeOf({ kind: 'import', id: 'i1' } as never)).toBeNull();
        expect(sameRunScope({ kind: 'line', id: 'G1' }, { kind: 'line', id: 'G2' })).toBe(false);
    });

    it('the last done and the newest AI run of a scope; in progress while queued or running', () => {
        expect(lastDoneRun(runs, { kind: 'tree' })?.id).toBe('C0004');
        expect(newestAiRun(runs, { kind: 'tree' })?.id).toBe('C0005');
        expect(lastDoneRun(runs, { kind: 'line', id: 'G0001' })?.id).toBe('C0003');
        expect(runInProgress(runs[0])).toBe(true);
        expect(runInProgress(runs[1])).toBe(false);
        expect(runInProgress(null)).toBe(false);
    });

    it('groups findings by the catalogue\'s order and filters them by state', () => {
        const fs = [finding('H-000000b1'), finding('A-000000a1', { state: 'accepted' }), finding('G-000000c1', { state: 'dismissed' }), finding('A-000000a2')]
            .map(parseHealthFinding) as HealthFinding[];
        expect(findingsByType(fs).map(g => [g.type, g.findings.length])).toEqual([['G', 1], ['A', 2], ['H', 1]]);
        expect(filterFindings(fs, 'new').map(f => f.id)).toEqual(['H-000000b1', 'A-000000a2']);
        expect(filterFindings(fs, 'accepted').map(f => f.id)).toEqual(['A-000000a1']);
        expect(filterFindings(fs, 'all')).toHaveLength(4);
    });

    it('orders the steps as the AI gave (§4, K6.10), its why with them; the rest after in their own order', () => {
        const steps = [{ kind: 'noSource' }, { kind: 'line-stuck', subject: 'Předci' }, { kind: 'line-stuck', subject: 'Potomci' }, { kind: 'decide' }];
        const out = orderedSteps(steps, [
            { kind: 'line-stuck', subject: 'Potomci', why: { cs: 'Krátká větev' } }, { kind: 'decide', why: { cs: 'Rychlé' } }, { kind: 'gone', why: { cs: '?' } },
        ]);
        expect(out.map(o => o.step.subject ?? o.step.kind)).toEqual(['Potomci', 'decide', 'noSource', 'Předci']);
        expect(out[0].why).toEqual({ cs: 'Krátká větev' });
        expect(out[2].why).toBeUndefined();
        expect(orderedSteps(steps, undefined).map(o => o.step)).toEqual(steps);
    });
});

describe('a check already at work, a late answer (spec 184 K0.9, the 8 s drobnost)', () => {
    const info = (id: string, extra: Record<string, unknown>): HealthRunInfo => parseHealthRunInfo(run(id, extra))!;

    it('the scope\'s AI check waiting or at work, the newest; a done one, another scope or no AI is none', () => {
        const runs = [
            info('C0005', { state: 'done' }),
            info('C0004', { state: 'running', scope: { kind: 'person', id: 'P0012' } }),
            info('C0003', { state: 'queued' }),
            info('C0002', { state: 'running' }),
        ];
        expect(activeRun(runs, { kind: 'tree' })?.id).toBe('C0003');
        expect(activeRun(runs, { kind: 'person', id: 'P0012' })?.id).toBe('C0004');
        expect(activeRun(runs, { kind: 'person', id: 'P0013' })).toBeNull();
        expect(activeRun([info('C0001', { state: 'running', ai: [] })], { kind: 'tree' })).toBeNull();
        expect(activeRun([], { kind: 'tree' })).toBeNull();
    });

    it('the check of the scope made since the ask (a minute of clock drift allowed), whatever its state', () => {
        const since = Date.parse('2026-11-28T09:10:00Z');
        const runs = [info('C0004', { at: '2026-11-28T09:10:20Z', state: 'queued' }), info('C0003', { at: '2026-11-28T08:00:00Z', state: 'running' })];
        expect(startedRunOf(runs, { kind: 'tree' }, since)?.id).toBe('C0004');
        expect(startedRunOf(runs, { kind: 'tree' }, since + 2 * 60_000)).toBeNull();
        expect(startedRunOf(runs, { kind: 'line', id: 'G0001' }, since)).toBeNull();
    });
});

describe('when the AI check starts (spec 184 §9)', () => {
    const A = ['health', 'health.ai', 'work.tasks', 'run.lines'];
    const B = [...A, 'health.now'];
    const limits = (running: number, maxRuns = 3) => ({ running, maxRuns });

    it('variant A by /status.limits: idle, both, Now off at the most runs; none said or no work.tasks or a device: after', () => {
        expect(healthWhenOffer(A, { limits: limits(0) })).toMatchObject({ mode: 'idle' });
        expect(healthWhenOffer(A, { limits: limits(1) })).toEqual({ mode: 'choose', finishes: false });
        expect(healthWhenOffer(A, { limits: limits(3) })).toMatchObject({ mode: 'choose', limit: { running: 3, max: 3 } });
        expect(healthWhenOffer(A, {})).toMatchObject({ mode: 'after' });
        expect(healthWhenOffer(['health', 'health.ai'], { limits: limits(1) })).toMatchObject({ mode: 'after' });
        expect(healthWhenOffer(A, { device: true, limits: limits(1) })).toMatchObject({ mode: 'after' });
    });

    it('variant B by /status.health.now and working; a research that finishes a large check itself', () => {
        const h = (now: { can: boolean; why?: string } | undefined, working?: number) => ({ rev: 'r1', ...(now ? { now } : {}), ...(working !== undefined ? { working } : {}) });
        expect(healthWhenOffer(B, { health: h({ can: true }, 0) })).toMatchObject({ mode: 'idle', finishes: true });
        expect(healthWhenOffer(B, { health: h({ can: true }, 1) })).toEqual({ mode: 'choose', finishes: true });
        expect(healthWhenOffer(B, { health: h({ can: false, why: 'limit' }, 3), limits: limits(3, 3) })).toMatchObject({ mode: 'choose', limit: { running: 3, max: 3 } });
        expect(healthWhenOffer(B, { health: h({ can: false, why: 'archive' }, 1) })).toMatchObject({ mode: 'after' });
        expect(healthWhenOffer(B, { health: h(undefined) })).toMatchObject({ mode: 'after' });
    });

    it('Now by default unless it is off; the marks: Now the agent in the terminal, After the agent through the bridge', () => {
        expect(healthWhenDefault({ mode: 'choose', finishes: false })).toBe('now');
        expect(healthWhenDefault({ mode: 'choose', limit: { running: 3, max: 3 }, finishes: false })).toBe('after');
        expect(healthWhenDefault({ mode: 'idle', finishes: false })).toBe('now');
        expect(healthWhenDefault({ mode: 'after', finishes: false })).toBe('after');
        expect(healthStartMark('now')).toEqual({ via: 'link', mark: 'agent' });
        expect(healthStartMark('after')).toEqual({ via: 'bridge', mark: 'bridgeAgent' });
    });

    it('the wait: a session\'s length less what the first run spent in it; unknown without them', () => {
        const now = Date.parse('2026-11-28T09:10:00Z');
        const w = (sessionSince?: string) => ({ who: 'agent', since: '2026-11-28T08:00:00Z', task: 'T1', ...(sessionSince ? { sessionSince } : {}) });
        expect(healthWaitMinutes([w('2026-11-28T09:00:00Z')], { gate: null, minutes: 30 }, now)).toBe(20);
        expect(healthWaitMinutes([w('2026-11-28T08:00:00Z')], { gate: null, minutes: 30 }, now)).toBe(1);
        expect(healthWaitMinutes([w()], { gate: null, minutes: 30 }, now)).toBeNull();
        expect(healthWaitMinutes([w('2026-11-28T09:00:00Z')], undefined, now)).toBeNull();
    });

    it('the sentences in every language, plural forms and missing parts left out', () => {
        try {
            for (const l of ['cs', 'en', 'de', 'pl'] as const) {
                setLanguage(l);
                const h = strings.health;
                expect(h.afterWait(2, 20)).toMatch(/2.*20/);
                expect(h.afterWait(null, null)).not.toMatch(/\(|null/);
                expect(h.nowLimit(3, 3)).toMatch(/3.*3/);
                expect(h.estWithAi('X', 3, null, null)).not.toContain('null');
                expect(h.runStartsAfter(null)).not.toContain('null');
            }
            setLanguage('cs');
            expect(strings.health.afterWait(2, 20)).toBe('Začne po aktuálním úkolu (před ní 2 úkoly, asi za 20 min).');
            expect(strings.health.afterWait(5, null)).toBe('Začne po aktuálním úkolu (před ní 5 úkolů).');
            expect(strings.health.nowLimit(3, 3)).toBe('Teď už běží 3 agenti (nejvíc 3). Kontrola začne po aktuálním úkolu.');
            // 184 C1: the wait in brackets of the one sentence, "starts after the current task" said once.
            expect(strings.health.nowLimit(3, 3, 3, 20)).toBe('Teď už běží 3 agenti (nejvíc 3). Kontrola začne po aktuálním úkolu (před ní 3 úkoly, asi za 20 min).');
            expect(strings.health.nowLimit(3, 3, null, 20)).toBe('Teď už běží 3 agenti (nejvíc 3). Kontrola začne po aktuálním úkolu (asi za 20 min).');
            for (const l of ['cs', 'en', 'de', 'pl'] as const) {
                setLanguage(l);
                const one = strings.health.nowLimit(3, 3, 2, 20);
                expect(one).toMatch(/\(.*2.*20.*\)\.$/);
            }
            setLanguage('en');
            expect(strings.health.nowLimit(1, 2, 1, null)).toBe('1 agent is already running (at most 2). The check starts after the current task (1 task ahead).');
            setLanguage('de');
            expect(strings.health.nowLimit(3, 3, 3, 20)).toBe('Es laufen bereits 3 Agenten (höchstens 3). Die Prüfung beginnt nach der aktuellen Aufgabe (3 Aufgaben davor, in etwa 20 Min.).');
            setLanguage('pl');
            expect(strings.health.nowLimit(5, 5)).toBe('Działa już 5 agentów (najwyżej 5). Kontrola zacznie się po bieżącym zadaniu.');
            expect(strings.health.nowLimit(3, 3)).toBe('Działają już 3 agenci (najwyżej 3). Kontrola zacznie się po bieżącym zadaniu.');
            expect(strings.health.nowLimit(3, 3, 3, 20)).toBe('Działają już 3 agenci (najwyżej 3). Kontrola zacznie się po bieżącym zadaniu (przed nią 3 zadania, za ok. 20 min).');
        } finally {
            setLanguage('en');
        }
    });
});

describe('the bridge calls', () => {
    afterEach(() => vi.unstubAllGlobals());
    const reply = (status: number, body: unknown) => {
        const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
        vi.stubGlobal('fetch', fetch);
        return fetch;
    };
    const sent = (f: ReturnType<typeof reply>, i = 0) => ({ url: String(f.mock.calls[i][0]), body: JSON.parse(String(f.mock.calls[i][1]?.body)) });

    it('POST /health asks the run (changed only when set); a refusal keeps its code and raw body', async () => {
        let f = reply(200, { id: 'C0003', task: 'T0400', estimate: { total: { minutes: [12, 25], sessions: 1 } } });
        const a = await postHealthRun('http://127.0.0.1:1/abc', ['G', 'A'], { kind: 'tree' }, false);
        expect(a).toMatchObject({ ok: true, body: { id: 'C0003', task: 'T0400', estimate: { minutes: [12, 25] } } });
        expect(sent(f)).toMatchObject({ body: { ai: ['G', 'A'], scope: { kind: 'tree' } } });
        expect(sent(f).url).toMatch(/^http:\/\/127\.0\.0\.1:1\/abc\/health/);
        expect(sent(f).body).not.toHaveProperty('changed');
        f = reply(409, { error: 'running', code: 'health.running', id: 'C0002' });
        const b = await postHealthRun('http://127.0.0.1:1/abc', ['G'], { kind: 'line', id: 'G0001' }, true);
        expect(b).toMatchObject({ ok: false, status: 409, code: 'health.running', raw: { id: 'C0002' } });
        expect(sent(f).body).toMatchObject({ changed: true, scope: { kind: 'line', id: 'G0001' } });
        // health.now: may a run take it up now, how many work.
        reply(200, { id: 'C0004', task: 'T0401', now: { can: false, why: 'limit' }, working: 3 });
        expect((await postHealthRun('http://b/t', ['G'], { kind: 'tree' }, false)).body).toMatchObject({ now: { can: false, why: 'limit' }, working: 3 });
    });

    it('a write waits longer than 8 s; no answer in time is said as such, not as a research that does not run', async () => {
        expect(HEALTH_WRITE_TIMEOUT_MS).toBeGreaterThan(8000);
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-11-28T10:42:00'));
        try {
            vi.stubGlobal('fetch', vi.fn((_u: string, init?: RequestInit) => new Promise((_res, rej) => {
                init?.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
            })));
            const p = postHealthRun('http://b/t', ['G'], { kind: 'tree' }, false);
            let done = false;
            void p.then(() => { done = true; });
            await vi.advanceTimersByTimeAsync(9000);
            expect(done).toBe(false);
            await vi.advanceTimersByTimeAsync(HEALTH_WRITE_TIMEOUT_MS);
            const a = await p;
            expect(a).toMatchObject({ ok: false, status: 0, timedOut: true });
            expect(healthRefusalText(a.raw, a.status, a.timedOut)).toBe(strings.health.refused.timeout);
            expect(healthRefusalText(a.raw, a.status, a.timedOut)).not.toBe(strings.health.aiOff);
        } finally {
            vi.useRealTimers();
        }
    });

    it('the estimate is dry and asked only with a pick', async () => {
        const f = reply(200, { estimate: { total: { minutes: [1, 2], sessions: 1 }, people: 4 } });
        expect(await postHealthDry('http://b/t', [], { kind: 'tree' }, false)).toBeNull();
        expect(f).not.toHaveBeenCalled();
        expect(await postHealthDry('http://b/t', ['G'], { kind: 'tree' }, false)).toMatchObject({ minutes: [1, 2], people: 4 });
        expect(sent(f).body).toMatchObject({ dry: true });
    });

    it('one finding to /audit/<id>, several to /audit with ids; the expected rev sent along', async () => {
        let f = reply(200, { finding: finding('A-000000a1', { state: 'accepted', task: 'T0501' }), rev: 'r4' });
        const one = await postAuditDecide('http://b/t', ['A-000000a1'], 'accept', 'r3');
        expect(sent(f).url).toMatch(/\/audit\/A-000000a1/);
        expect(sent(f).body).toEqual({ do: 'accept', expect: 'r3' });
        expect(one.body?.findings.map(x => x.state)).toEqual(['accepted']);
        expect(one.body?.rev).toBe('r4');
        f = reply(200, { findings: [finding('A-000000a1', { state: 'dismissed' }), finding('A-000000a2', { state: 'dismissed' })], rev: 'r5' });
        const many = await postAuditDecide('http://b/t', ['A-000000a1', 'A-000000a2'], 'dismiss');
        expect(sent(f).url).toMatch(/\/audit(\?|$)/);
        expect(sent(f).body).toEqual({ ids: ['A-000000a1', 'A-000000a2'], do: 'dismiss' });
        expect(many.body?.findings).toHaveLength(2);
        reply(409, { code: 'health.rev', rev: 'r9' });
        expect(await postAuditDecide('http://b/t', ['A-000000a1'], 'undo', 'r3')).toMatchObject({ ok: false, code: 'health.rev', raw: { rev: 'r9' } });
    });

    // 1217: `queue: "next"` (feature audit.acceptNext) only with an accept, only when asked; without it as before.
    it('an accept asked next carries queue "next"; dismiss, undo and a plain accept never do', async () => {
        let f = reply(200, { finding: finding('A-000000a1', { state: 'accepted', task: 'T0501' }), rev: 'r4' });
        await postAuditDecide('http://b/t', ['A-000000a1'], 'accept', 'r3', true);
        expect(sent(f).body).toEqual({ do: 'accept', expect: 'r3', queue: 'next' });
        f = reply(200, { findings: [], rev: 'r5' });
        await decideAudit('http://b/next', ['A-000000a1', 'A-000000a2'], 'accept', undefined, undefined, true);
        expect(sent(f).body).toEqual({ ids: ['A-000000a1', 'A-000000a2'], do: 'accept', queue: 'next' });
        for (const what of ['dismiss', 'undo'] as const) {
            f = reply(200, { finding: finding('A-000000a1'), rev: 'r6' });
            await postAuditDecide('http://b/t', ['A-000000a1'], what, undefined, true);
            expect(sent(f).body).toEqual({ do: what });
        }
        f = reply(200, { finding: finding('A-000000a1'), rev: 'r7' });
        await postAuditDecide('http://b/t', ['A-000000a1'], 'accept');
        expect(sent(f).body).toEqual({ do: 'accept' });
    });

    it('the research offers next only with audit.acceptNext; the choice is "next" until another is kept', () => {
        expect(researchAcceptsNext(['health', 'health.ai', 'audit.decide'])).toBe(false);
        expect(researchAcceptsNext(['health', 'health.ai', 'audit.decide', 'audit.acceptNext'])).toBe(true);
        expect(researchAcceptsNext(['audit.acceptNext'])).toBe(false);
        const kept = new Map<string, string>();
        vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
        expect(readAcceptQueue()).toBe('next');
        writeAcceptQueue('queue');
        expect(readAcceptQueue()).toBe('queue');
        writeAcceptQueue('next');
        expect(readAcceptQueue()).toBe('next');
        // No storage (a private window that refuses it): the default, nothing thrown.
        vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } });
        expect(() => writeAcceptQueue('queue')).not.toThrow();
        expect(readAcceptQueue()).toBe('next');
    });

    it('stop; a bridge out of reach is status 0, nothing thrown', async () => {
        reply(200, { ok: true, id: 'C0003', state: 'stopped' });
        expect(await postHealthStop('http://b/t', 'C0003')).toMatchObject({ ok: true, body: { state: 'stopped' } });
        vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
        expect(await postHealthStop('http://b/t', 'C0003')).toMatchObject({ ok: false, status: 0, body: null });
    });
});

describe('POST /health turned down as busy (1216: not "did not answer in time")', () => {
    afterEach(() => vi.unstubAllGlobals());
    type Reply = { status: number; body: unknown; headers?: Record<string, string> };
    const replies = (...list: Reply[]) => {
        const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
            const r = list.shift() ?? { status: 500, body: {} };
            return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
        });
        vi.stubGlobal('fetch', fetch);
        return fetch;
    };
    const busy: Reply = { status: 503, body: { error: 'the research is busy — ask again in a moment', code: 'research.busy', retry: 5 }, headers: { 'Retry-After': '3' } };
    const made: Reply = { status: 200, body: { id: 'C0003', task: 'T0400', estimate: { total: { minutes: [12, 25], sessions: 1 } } } };
    const ask = (go?: () => boolean) => {
        const waits: number[] = [];
        const p = askHealthRun('http://b/t', ['G'], { kind: 'tree' }, false, go, async ms => { waits.push(ms); });
        return { p, waits };
    };

    it('a busy answer keeps its Retry-After and reads as busy, a refusal or a late answer does not', async () => {
        replies(busy);
        const a = await postHealthRun('http://b/t', ['G'], { kind: 'tree' }, false);
        expect(a).toMatchObject({ ok: false, status: 503, code: 'research.busy', retryAfter: 3 });
        expect(healthAskBusy(a)).toBe(true);
        expect(healthAskBusy({ ok: false, status: 503, body: null, raw: null })).toBe(true);
        expect(healthAskBusy({ ok: false, status: 409, body: null, code: 'health.running', raw: null })).toBe(false);
        expect(healthAskBusy({ ok: false, status: 0, body: null, raw: null, timedOut: true })).toBe(false);
    });

    it('asked again after the Retry-After while busy: set up on the third ask', async () => {
        const f = replies(busy, busy, made);
        const { p, waits } = ask();
        expect(await p).toMatchObject({ ok: true, body: { id: 'C0003', task: 'T0400' } });
        expect(f).toHaveBeenCalledTimes(3);
        expect(waits).toEqual([3000, 3000]);
    });

    it('busy each time: three more asks, then the busy answer; 5 s when nothing says how long', async () => {
        const bare: Reply = { status: 503, body: { code: 'research.busy' } };
        const f = replies(bare, bare, bare, bare, made);
        const { p, waits } = ask();
        const a = await p;
        expect(HEALTH_BUSY_RETRIES).toBe(3);
        expect(f).toHaveBeenCalledTimes(1 + HEALTH_BUSY_RETRIES);
        expect(waits).toEqual([5000, 5000, 5000]);
        expect(healthAskBusy(a)).toBe(true);
    });

    it('a refusal is not asked again; the report closed meanwhile ends the asking', async () => {
        let f = replies({ status: 409, body: { code: 'health.running', id: 'C0002' } }, made);
        expect((await ask().p).code).toBe('health.running');
        expect(f).toHaveBeenCalledTimes(1);
        f = replies(busy, made);
        let open = true;
        const p = askHealthRun('http://b/t', ['G'], { kind: 'tree' }, false, () => open, async () => { open = false; });
        expect(healthAskBusy(await p)).toBe(true);
        expect(f).toHaveBeenCalledTimes(1);
    });
});

describe('a decision soon after another one (091, verification 1128 finding 1)', () => {
    afterEach(() => { vi.unstubAllGlobals(); forgetAuditRevs(); });
    type Reply = { status: number; body: unknown; headers?: Record<string, string> };
    const replies = (...list: Reply[]) => {
        const fetch = vi.fn(async (_url: string, _init?: RequestInit) => {
            const r = list.shift() ?? { status: 500, body: {} };
            return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
        });
        vi.stubGlobal('fetch', fetch);
        return fetch;
    };
    const expected = (f: ReturnType<typeof replies>, i: number) => JSON.parse(String(f.mock.calls[i][1]?.body)).expect;
    const ok = (rev: string, id = 'A-000000a1') => ({ status: 200, body: { finding: finding(id, { state: 'dismissed' }), rev } });

    it('the next decision expects the rev the previous one answered, not the stale /status rev', async () => {
        const f = replies(ok('r2'), ok('r3', 'B-000000b1'));
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1')).ok).toBe(true);
        // /status still says r1 (its poll has not caught up): one POST, over r2.
        expect((await decideAudit('http://b/t', ['B-000000b1'], 'dismiss', 'r1')).ok).toBe(true);
        expect(f).toHaveBeenCalledTimes(2);
        expect([expected(f, 0), expected(f, 1)]).toEqual(['r1', 'r2']);
        // Once /status moved on, its rev counts.
        expect(auditExpectRev('http://b/t', 'r7')).toBe('r7');
        expect(auditExpectRev('http://b/t', 'r1')).toBe('r3');
    });

    it('a moved rev is asked once more over the research\'s new one', async () => {
        const f = replies({ status: 409, body: { code: 'health.rev', rev: 'r9' } }, ok('r10'));
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1')).ok).toBe(true);
        expect([expected(f, 0), expected(f, 1)]).toEqual(['r1', 'r9']);
    });

    it('a busy research is asked once more after its Retry-After; twice busy: refused', async () => {
        const waits: number[] = [];
        const wait = async (ms: number) => { waits.push(ms); };
        const busy: Reply = { status: 503, body: { error: 'the research is busy — ask again in a moment', code: 'research.busy', retry: 5 }, headers: { 'Retry-After': '3' } };
        let f = replies(busy, ok('r2'));
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1', wait)).ok).toBe(true);
        expect(f).toHaveBeenCalledTimes(2);
        expect(waits).toEqual([3000]);
        forgetAuditRevs();
        f = replies(busy, busy, ok('r2'));
        const a = await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1', wait);
        expect(a).toMatchObject({ ok: false, code: 'research.busy', retryAfter: 3 });
        expect(f).toHaveBeenCalledTimes(2);
        // Busy, then the rev moved meanwhile: each once.
        f = replies(busy, { status: 409, body: { code: 'health.rev', rev: 'r5' } }, ok('r6'));
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1', wait)).ok).toBe(true);
        expect(f).toHaveBeenCalledTimes(3);
        expect(expected(f, 2)).toBe('r5');
    });

    it('quick decisions are queued: one POST at a time, each over the rev the previous answered; a busy head waits once', async () => {
        // A fake bridge: one rev, a write takes a while, the first ask finds the research busy (someone else writing).
        let rev = 'r1';
        let n = 0;
        let inFlight = 0;
        let most = 0;
        let failOnce = false;
        const sentExpect: string[] = [];
        const fetch = vi.fn(async (_url: string, init?: RequestInit) => {
            inFlight++;
            most = Math.max(most, inFlight);
            await new Promise(res => setTimeout(res, 5));
            inFlight--;
            const body = JSON.parse(String(init?.body));
            sentExpect.push(body.expect);
            if (failOnce) { failOnce = false; return new Response(JSON.stringify({ code: 'audit.failed' }), { status: 500 }); }
            if (n++ === 0) return new Response(JSON.stringify({ code: 'research.busy', retry: 5 }), { status: 503, headers: { 'Retry-After': '5' } });
            if (body.expect !== rev) return new Response(JSON.stringify({ code: 'health.rev', rev }), { status: 409 });
            rev = `r${Number(rev.slice(1)) + 1}`;
            const ids: string[] = body.ids ?? [String(_url).split('/audit/')[1].split('?')[0]];
            return new Response(JSON.stringify(ids.length === 1 && !body.ids
                ? { finding: finding(ids[0], { state: 'accepted' }), rev }
                : { findings: ids.map(id => finding(id, { state: 'accepted' })), rev }), { status: 200 });
        });
        vi.stubGlobal('fetch', fetch);
        const waits: number[] = [];
        const wait = async (ms: number) => { waits.push(ms); };
        // Accept A, dismiss B, accept all of G: clicked before the research answered any; /status stays r1.
        const all = await Promise.all([
            decideAudit('http://b/q', ['A-000000a1'], 'accept', () => 'r1', wait),
            decideAudit('http://b/q', ['B-000000b1'], 'dismiss', () => 'r1', wait),
            decideAudit('http://b/q', ['G-000000c1', 'G-000000c2'], 'accept', () => 'r1', wait),
        ]);
        expect(all.map(a => a.ok)).toEqual([true, true, true]);
        expect(most).toBe(1);
        expect(fetch).toHaveBeenCalledTimes(4);
        expect(sentExpect).toEqual(['r1', 'r1', 'r2', 'r3']);
        expect(waits).toEqual([5000]);
        expect(all[2].body?.findings.map(f => f.id)).toEqual(['G-000000c1', 'G-000000c2']);
        // A refused decision does not stop the ones behind it.
        failOnce = true;
        const failed = decideAudit('http://b/q', ['A-000000a1'], 'undo', () => 'r4', wait);
        const next = decideAudit('http://b/q', ['A-000000a1'], 'undo', () => 'r4', wait);
        expect((await failed).ok).toBe(false);
        expect((await next).ok).toBe(true);
    });

    it('/status catching up with only a rev in between still means the newest own answer (finding 2)', async () => {
        const f = replies(ok('r1'), ok('r2', 'B-000000b1'), ok('r3'));
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'accept', 'r0')).ok).toBe(true);
        expect((await decideAudit('http://b/t', ['B-000000b1'], 'undo', 'r0')).ok).toBe(true);
        // The poll shows r1 (the first answer), not yet r2.
        expect(auditExpectRev('http://b/t', 'r1')).toBe('r2');
        expect((await decideAudit('http://b/t', ['A-000000a1'], 'dismiss', 'r1')).ok).toBe(true);
        expect([expected(f, 0), expected(f, 1), expected(f, 2)]).toEqual(['r0', 'r1', 'r2']);
        expect(f).toHaveBeenCalledTimes(3);
        expect(auditExpectRev('http://b/t', 'r2')).toBe('r3');
        // Someone else wrote: /status shows a rev of its own, that one counts and starts a new series.
        expect(auditExpectRev('http://b/t', 'x9')).toBe('x9');
    });

    it('a refusal reads in the app\'s language by its code, never the research\'s English sentence', () => {
        const raw = { error: 'the research is busy — ask again in a moment', code: 'research.busy' };
        try {
            for (const l of ['cs', 'en', 'de', 'pl'] as const) {
                setLanguage(l);
                const t = healthRefusalText(raw, 503);
                expect(t).toBe(strings.health.refused.busy);
                expect(t).not.toContain('ask again');
                expect(healthRefusalText({ error: 'its task T0003 has started', code: 'audit.started' }, 409)).toBe(strings.health.refused.started);
                expect(healthRefusalText({ error: 'something new', code: 'audit.whatever' }, 409)).toBe(strings.health.refused.other);
                expect(healthRefusalText(null, 0)).toBe(strings.health.aiOff);
            }
        } finally {
            setLanguage('en');
        }
    });
});

describe('"Order adjusted by the AI check" (091, verification 1128 finding 2)', () => {
    const steps = [{ kind: 'people-empty' }, { kind: 'line-stuck', subject: 'G0002' }];
    const why = { en: 'first' };

    it('only when the AI\'s order placed at least one of the report\'s steps', () => {
        // The research no longer has the steps the AI ordered: nothing moved, no sentence.
        expect(aiOrderPlacesSteps(steps, [{ kind: 'queue-empty', why }, { kind: 'line-stuck', subject: 'G0001', why }])).toBe(false);
        expect(aiOrderPlacesSteps(steps, undefined)).toBe(false);
        expect(aiOrderPlacesSteps(steps, [])).toBe(false);
        expect(aiOrderPlacesSteps(steps, [{ kind: 'queue-empty', why }, { kind: 'line-stuck', subject: 'G0002', why }])).toBe(true);
        expect(aiOrderPlacesSteps(steps, [{ kind: 'line-stuck', why }])).toBe(true);
    });

    it('one full stop after the day in every language', () => {
        const now = new Date('2026-11-28T12:00:00Z');
        try {
            for (const l of ['cs', 'en', 'de', 'pl'] as const) {
                setLanguage(l);
                for (const at of ['2026-11-28T09:10:00Z', '2025-03-04T09:10:00Z']) {
                    const t = strings.health.orderByAi(healthDay(at, l, now));
                    expect(t, `${l} ${at}`).not.toMatch(/\.\.|\. \.$/);
                    expect(t, `${l} ${at}`).toMatch(/\.$/);
                }
            }
            setLanguage('cs');
            expect(strings.health.orderByAi(healthDay('2026-11-28T09:10:00Z', 'cs', now))).toBe('Pořadí upravila AI kontrola 28. 11.');
            setLanguage('de');
            expect(strings.health.orderByAi(healthDay('2026-11-28T09:10:00Z', 'de', now))).toBe('Reihenfolge von der KI-Prüfung am 28.11. angepasst.');
        } finally {
            setLanguage('en');
        }
    });
});
