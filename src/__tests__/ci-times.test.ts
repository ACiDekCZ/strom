import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    attemptReport,
    classifyStep,
    expectedJobs,
    formatTable,
    parseE2eLog,
    parseUnitLog,
    partsOf,
    specTimes,
} from '../../scripts/ci-times.mjs';

// The CI time report (scripts/ci-times.mjs, plan B083 package 03) on saved
// GitHub Actions answers of two beta runs: 49942281459 (green) and
// 49938405582 (shard 4 failed in apt, shard 7 in a test). Every part of the
// suite must be reported even when it failed, was cancelled or is missing,
// and the counts must add up. No network.

const FIX = join(__dirname, 'fixtures', 'ci-times');
const OK = '49942281459';
const FAIL = '49938405582';

interface Job {
    id: number;
    name: string;
    status: string;
    conclusion: string | null;
    run_attempt: number;
    created_at: string;
    started_at: string | null;
    completed_at: string | null;
    steps: { name: string; status: string; conclusion: string | null; number: number; started_at: string | null; completed_at: string | null }[];
}
interface Saved {
    run: { id: number; run_attempt: number; run_started_at: string; head_branch: string; event: string; head_sha: string };
    jobs: { total_count: number; jobs: Job[] };
}

function load(runId: string): Saved {
    return JSON.parse(readFileSync(join(FIX, `run-${runId}.json`), 'utf8')) as Saved;
}

function logs(runId: string, jobs: Job[]): Map<number, string | null> {
    const m = new Map<number, string | null>();
    for (const j of jobs) {
        const shard = /^e2e \((\d+)\)$/.exec(j.name);
        if (!shard && j.name !== 'unit') continue;
        const file = shard ? `log-e2e-${shard[1]}-${runId}.txt` : `log-unit-${runId}.txt`;
        m.set(j.id, readFileSync(join(FIX, file), 'utf8'));
    }
    return m;
}

function report(runId: string, change?: (jobs: Job[], logs: Map<number, string | null>) => Job[], expectE2e?: number) {
    const saved = load(runId);
    let jobs: Job[] = structuredClone(saved.jobs.jobs);
    const l = logs(runId, jobs);
    if (change) jobs = change(jobs, l);
    return attemptReport({ run: saved.run, attempt: saved.run.run_attempt, runStartedAt: saved.run.run_started_at, jobs, logs: l, expectE2e });
}

const job = (r: ReturnType<typeof report>, name: string) => r.jobs.find((j) => j.name === name)!;

describe('ci-times: a green run', () => {
    const r = report(OK);

    it('reports unit and all 8 e2e shards with their counts, and nothing is wrong', () => {
        expect(r.problems).toEqual([]);
        for (let s = 1; s <= 8; s++) {
            const j = job(r, `e2e (${s})`);
            expect(j.missing).toBeUndefined();
            expect(j.counts?.planned).toBeGreaterThan(800);
            expect(j.counts?.shard).toBe(s);
        }
        expect(r.e2e).toMatchObject({ shards_expected: 8, shards_with_counts: 8, complete: true, planned: 6858 });
        const o = r.e2e.outcomes;
        expect(o.passed + o.flaky + o.failed + o.skipped + o.did_not_run + o.interrupted).toBe(6858);
        expect(o).toMatchObject({ passed: 6800, flaky: 2, failed: 0, skipped: 56 });
    });

    it('reads the unit counts and checks that they add up', () => {
        const c = job(r, 'unit').counts!;
        expect(c.files).toEqual({ parts: { passed: 1029 }, total: 1029 });
        expect(c.tests).toEqual({ parts: { passed: 25657, skipped: 5 }, total: 25662 });
        expect(c.duration_s).toBe(363.93);
    });

    it('splits a shard into wait, preparation (system libraries apart), tests and clean-up', () => {
        const j = job(r, 'e2e (4)');
        expect(j.wait_s).toBe(2);
        expect(j.phases!.tests).toBe(953);
        expect(j.prep!.pw_deps).toBeGreaterThan(0);
        expect(j.prep!.npm_ci).toBeGreaterThan(0);
        expect(j.phases!.prep).toBe(Object.values(j.prep!).reduce((a, b) => a + b, 0));
        expect(j.phases!.prep + j.phases!.tests + j.phases!.cleanup + j.phases!.other).toBeLessThanOrEqual(j.total_s! + 2);
        expect(r.e2e.start_spread_s).toBe(5);
    });

    it('a total that differs from the expected number of tests is a problem', () => {
        expect(report(OK, undefined, 6858).problems).toEqual([]);
        expect(report(OK, undefined, 6900).problems).toEqual(['e2e: the shards add up to 6858 tests, 6900 expected']);
    });
});

describe('ci-times: a failed run', () => {
    const r = report(FAIL);

    it('keeps the shard that failed in apt, says where, and marks the total incomplete', () => {
        const j = job(r, 'e2e (4)');
        expect(j.conclusion).toBe('failure');
        expect(j.failed_step).toBe('Install Playwright system libraries');
        expect(j.phases!.tests).toBe(0);
        expect(r.e2e).toMatchObject({ shards_with_counts: 7, complete: false, planned: 6001 });
        expect(r.problems).toEqual([
            'e2e (4): failure in "Install Playwright system libraries"',
            'e2e (4): no test counts (tests step skipped)',
            'e2e (7): failure in "E2E tests (shard 7/8)"',
            'e2e: counts from 7 of 8 shards, the total is incomplete',
        ]);
    });

    it('counts the failed test of shard 7', () => {
        expect(job(r, 'e2e (7)').counts?.outcomes).toMatchObject({ passed: 856, failed: 1, skipped: 0 });
        expect(r.e2e.outcomes.failed).toBe(1);
    });

    it('the table shows every part and the problems', () => {
        const t = formatTable({ attempts: [r] });
        for (let s = 1; s <= 8; s++) expect(t).toContain(`e2e (${s})`);
        expect(t).toContain('INCOMPLETE');
        expect(t).toContain('! e2e (4): failure in "Install Playwright system libraries"');
    });
});

describe('ci-times: parts that are not there', () => {
    it('a shard missing from the API answer is reported as missing, not left out', () => {
        const r = report(OK, (jobs) => jobs.filter((j) => j.name !== 'e2e (6)'));
        expect(job(r, 'e2e (6)')).toEqual({ name: 'e2e (6)', missing: true });
        expect(r.problems).toContain('e2e (6): missing from the API answer');
        expect(r.problems).toContain('e2e: counts from 7 of 8 shards, the total is incomplete');
        expect(formatTable({ attempts: [r] })).toMatch(/e2e \(6\)\s+MISSING/);
    });

    it('a missing unit job is a problem too', () => {
        const r = report(OK, (jobs) => jobs.filter((j) => j.name !== 'unit'));
        // Nothing says the run had one unit job: today's parts are expected.
        expect(r.problems).toEqual(['unit (1): missing from the API answer', 'unit (2): missing from the API answer']);
    });

    it('a cancelled shard whose log cannot be read stays in the report', () => {
        const r = report(OK, (jobs, l) => {
            const j = jobs.find((x) => x.name === 'e2e (3)')!;
            j.conclusion = 'cancelled';
            const t = j.steps.find((s) => s.name.startsWith('E2E tests'))!;
            t.conclusion = 'cancelled';
            l.set(j.id, null);
            return jobs;
        });
        expect(job(r, 'e2e (3)').conclusion).toBe('cancelled');
        expect(r.problems).toEqual([
            'e2e (3): cancelled in "E2E tests (shard 3/8)"',
            'e2e (3): log not readable, no test counts',
            'e2e: counts from 7 of 8 shards, the total is incomplete',
        ]);
    });

    it('a job still queued has no times and is a problem', () => {
        const r = report(OK, (jobs) => {
            const j = jobs.find((x) => x.name === 'e2e (8)')!;
            Object.assign(j, { status: 'queued', conclusion: null, started_at: j.created_at, completed_at: null, steps: [] });
            return jobs;
        });
        expect(job(r, 'e2e (8)')).toMatchObject({ wait_s: null, total_s: null });
        expect(r.problems[0]).toBe('e2e (8): queued, not completed');
    });

    it('another attempt of a run is its own report with its number', () => {
        const saved = load(OK);
        const jobs = structuredClone(saved.jobs.jobs).map((j) => ({ ...j, run_attempt: 2 }));
        const r = attemptReport({ run: { ...saved.run, run_attempt: 2 }, attempt: 2, runStartedAt: saved.run.run_started_at, jobs, logs: logs(OK, jobs) });
        expect(r.attempt).toBe(2);
        expect(r.jobs.every((j) => j.missing || j.attempt === 2)).toBe(true);
        expect(r.problems).toEqual([]);
    });

    it('without logs the times are there and no counts are claimed', () => {
        const saved = load(FAIL);
        const r = attemptReport({ run: saved.run, attempt: 1, runStartedAt: saved.run.run_started_at, jobs: saved.jobs.jobs, logs: null });
        expect(r.logs_read).toBe(false);
        expect(job(r, 'e2e (1)').counts).toBeNull();
        expect(r.problems).not.toContain('e2e: counts from 0 of 8 shards, the total is incomplete');
        expect(formatTable({ attempts: [r] })).toContain('e2e: no test counts (--no-logs)');
    });

    it('a tag run expects no e2e shards', () => {
        expect(expectedJobs({ event: 'push', head_branch: 'v3.20.0' })).toEqual(['build', 'typecheck', 'unit (1)', 'unit (2)']);
        expect(expectedJobs({ event: 'push', head_branch: 'beta' })).toHaveLength(16);
    });

    it('the run says its own number of parts: 12 shards and 2 unit parts, or 8 and one unit job before', () => {
        expect(partsOf(load(OK).jobs.jobs)).toEqual({ e2e: 8, unit: 0 });
        const step = (name: string) => [{ name }];
        const now = [{ name: 'unit (1)', steps: step('Unit tests (part 1/3)') }, { name: 'e2e (1)', steps: [] }, { name: 'e2e (2)', steps: step('E2E tests (shard 2/10)') }];
        expect(partsOf(now)).toEqual({ e2e: 10, unit: 3 });
        expect(partsOf([])).toEqual({ e2e: 12, unit: 2 });
        const r = attemptReport({ run: load(OK).run, attempt: 1, runStartedAt: null, jobs: [], logs: null });
        expect(r.problems).toContain('e2e (12): missing from the API answer');
        expect(r.problems).toContain('unit (2): missing from the API answer');
    });
});

describe('ci-times: counts that do not add up', () => {
    const shard = readFileSync(join(FIX, `log-e2e-7-${FAIL}.txt`), 'utf8');

    it('outcome lines that miss planned tests are a problem', () => {
        const r = report(FAIL, (jobs, l) => {
            const j = jobs.find((x) => x.name === 'e2e (7)')!;
            l.set(j.id, shard.replace('  856 passed (12.1m)', '  850 passed (12.1m)'));
            return jobs;
        });
        expect(r.problems).toContain('e2e (7): outcomes add up to 851, not the 857 planned');
        expect(r.problems).toContain('e2e (7): summary passed 856 ≠ reporter 850');
    });

    it('a log without the summary line is a problem', () => {
        const r = report(FAIL, (jobs, l) => {
            const j = jobs.find((x) => x.name === 'e2e (7)')!;
            l.set(j.id, shard.replace(/^.*Shard 7\/8: .*$/m, ''));
            return jobs;
        });
        expect(r.problems).toContain('e2e (7): no "Shard 7/8" summary line');
    });

    it('unit tests that do not add up to their total are a problem', () => {
        const r = report(OK, (jobs, l) => {
            const j = jobs.find((x) => x.name === 'unit')!;
            l.set(j.id, (l.get(j.id) as string).replace('25657', '25600'));
            return jobs;
        });
        expect(r.problems).toEqual(['unit: tests add up to 25605, not 25662']);
    });
});

describe('ci-times: parsing', () => {
    it('ignores apt\'s "Running kernel" and the summary step\'s own source in the log', () => {
        const c = parseE2eLog(readFileSync(join(FIX, `log-e2e-7-${FAIL}.txt`), 'utf8'));
        expect(c).toMatchObject({ planned: 857, workers: 3, shard: 7, duration: '12.1m' });
        expect(c.summary).toEqual({ shard: 7, passed: 856, flaky: 0, failed: 1, skipped: null, seconds: 723 });
    });

    it('reads the summary line with skipped tests (deploy.yml since B083)', () => {
        const c = parseE2eLog('2026-12-18T00:00:00.0Z Running 3 tests using 3 workers, shard 2 of 8\n  1 skipped\n  2 passed (5.0s)\nShard 2/8: 2 passed, 0 flaky, 0 failed, 1 skipped, 5 s\n');
        expect(c.summary).toEqual({ shard: 2, passed: 2, flaky: 0, failed: 0, skipped: 1, seconds: 5 });
        expect(c.outcomes).toMatchObject({ passed: 2, skipped: 1 });
    });

    it('a log with no tests run has no counts', () => {
        const c = parseE2eLog(readFileSync(join(FIX, `log-e2e-4-${FAIL}.txt`), 'utf8'));
        expect(c).toMatchObject({ planned: null, outcomes: null, summary: null });
    });

    it('reads Vitest\'s coloured summary', () => {
        const c = parseUnitLog(readFileSync(join(FIX, `log-unit-${FAIL}.txt`), 'utf8'));
        expect(c.tests?.total).toBe(25662);
        expect(c.files?.total).toBe(1029);
    });

    it('classifies the old and the new preparation steps', () => {
        expect(classifyStep('Install Playwright')).toEqual({ phase: 'prep', kind: 'pw_browsers' });
        expect(classifyStep('Install Playwright browsers')).toEqual({ phase: 'prep', kind: 'pw_browsers' });
        expect(classifyStep('Install Playwright system libraries')).toEqual({ phase: 'prep', kind: 'pw_deps' });
        expect(classifyStep('Post Cache Playwright browsers')).toEqual({ phase: 'cleanup', kind: null });
        expect(classifyStep('Upload e2e report')).toEqual({ phase: 'cleanup', kind: null });
        expect(classifyStep('E2E tests (shard 3/8)')).toEqual({ phase: 'tests', kind: null });
        expect(classifyStep('Unit tests')).toEqual({ phase: 'tests', kind: null });
        expect(classifyStep('Unit tests (part 1/2)')).toEqual({ phase: 'tests', kind: null });
    });

    it('every named step of the unit and e2e jobs in deploy.yml is measured as prep, tests or clean-up', () => {
        const yml = readFileSync(join(__dirname, '..', '..', '.github', 'workflows', 'deploy.yml'), 'utf8');
        const block = (from: string, to: string) => yml.slice(yml.indexOf(`\n  ${from}:\n`), yml.indexOf(`\n  ${to}:\n`));
        for (const [from, to] of [['unit', 'typecheck'], ['e2e', 'deploy-pwa']]) {
            const names = [...block(from, to).matchAll(/^ {6}- name: (.+)$/gm)].map((m) => m[1].trim());
            expect(names.length).toBeGreaterThan(2);
            for (const n of names) expect([n, classifyStep(n).phase]).not.toEqual([n, 'other']);
        }
        expect(block('e2e', 'deploy-pwa')).toContain('- name: Install Playwright system libraries');
        expect(block('e2e', 'deploy-pwa')).toContain('- name: Install Playwright browsers');
    });
});

describe('ci-times: spec times from the e2e JSON reports', () => {
    it('adds every attempt of a test to its spec file', () => {
        const rep = {
            suites: [
                {
                    title: 'a.spec.ts',
                    file: 'a.spec.ts',
                    specs: [{ title: 't1', file: 'a.spec.ts', tests: [{ status: 'flaky', results: [{ duration: 4000, retry: 0 }, { duration: 3000, retry: 1 }] }] }],
                    suites: [{ title: 'inner', file: 'a.spec.ts', specs: [{ title: 't2', file: 'a.spec.ts', tests: [{ status: 'expected', results: [{ duration: 1000, retry: 0 }] }] }] }],
                },
                { title: 'b.spec.ts', file: 'b.spec.ts', specs: [{ title: 't3', file: 'b.spec.ts', tests: [{ status: 'unexpected', results: [{ duration: 500, retry: 0 }, { duration: 600, retry: 1 }] }] }] },
            ],
        };
        expect(specTimes([rep])).toEqual([
            { file: 'a.spec.ts', tests: 2, results: 3, retries: 1, ms: 8000, s: 8, flaky: 1, failed: 0 },
            { file: 'b.spec.ts', tests: 1, results: 2, retries: 1, ms: 1100, s: 1, flaky: 0, failed: 1 },
        ]);
    });
});
