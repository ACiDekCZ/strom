#!/usr/bin/env node
// Times of the app's CI (deploy.yml) per run, attempt, job and step, read
// from the GitHub Actions API with `gh api` (read only).
//
//   node scripts/ci-times.mjs <run-id...>          the given runs
//   node scripts/ci-times.mjs --last 10            the last completed runs on beta
//     --branch <b>      branch for --last (default beta)
//     --repo <o/r>      repository (default ACiDekCZ/strom)
//     --json <file|->   the whole report as JSON (- = stdout, no table)
//     --no-logs         no job logs: times only, no test counts
//     --specs           also the e2e-report-* artifacts: seconds per spec file
//     --expect-e2e <n>  the number of e2e tests the shards must add up to
//
// Every part of the suite is reported: the unit parts and the e2e shards (as
// many as the run's own steps say, "shard 3/12"; and build, typecheck). A job that failed, was cancelled or is missing from the API
// answer stays in the report with what is known and a problem line; it is
// never left out silently. Each attempt of a re-run run is its own entry.
//
// A job's time is split into the wait for a runner (created → started),
// preparation (runner set-up, checkout, Node, npm ci, download, caches,
// Playwright browsers, Playwright system libraries), the tests themselves
// and the clean-up (summary, uploads, post steps). The counts come from the
// job logs: Playwright's "Running N tests … shard s of n" and its outcome
// lines, the summary step's "Shard s/n: …" line, Vitest's "Test Files" and
// "Tests" lines; each must add up, else a problem line says where.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The parts of deploy.yml now; an older run says its own (partsOf). */
export const PARTS = { e2e: 12, unit: 2 };
const OTHER_JOBS = ['build', 'typecheck'];

export const PREP_KINDS = ['runner', 'checkout', 'node', 'npm_ci', 'download', 'cache', 'pw_browsers', 'pw_deps', 'other'];

const sec = (a, b) => {
    if (!a || !b) return null;
    const d = (Date.parse(b) - Date.parse(a)) / 1000;
    return Number.isFinite(d) ? Math.max(0, Math.round(d)) : null;
};

/**
 * Which part of a job a step is: preparation (with its kind), the tests,
 * clean-up, or other (e.g. "Get version info" of the build).
 * The old combined "Install Playwright" step (browsers with --with-deps)
 * counts as browsers.
 */
export function classifyStep(name) {
    const n = String(name ?? '');
    if (n === 'Set up job') return { phase: 'prep', kind: 'runner' };
    if (/^Run actions\/checkout@/.test(n)) return { phase: 'prep', kind: 'checkout' };
    if (/^Run actions\/setup-node@/.test(n)) return { phase: 'prep', kind: 'node' };
    if (n === 'Install dependencies' || /^Run npm ci$/.test(n)) return { phase: 'prep', kind: 'npm_ci' };
    if (n === 'Download build' || /^Run actions\/download-artifact@/.test(n)) return { phase: 'prep', kind: 'download' };
    if (/^Post /.test(n) || n === 'Complete job') return { phase: 'cleanup', kind: null };
    if (/^Cache /.test(n) || /^Run actions\/cache@/.test(n)) return { phase: 'prep', kind: 'cache' };
    if (n === 'Install Playwright system libraries') return { phase: 'prep', kind: 'pw_deps' };
    if (n === 'Install Playwright browsers' || n === 'Install Playwright') return { phase: 'prep', kind: 'pw_browsers' };
    if (n === 'Playwright version' || n === 'Clone strom-doc main') return { phase: 'prep', kind: 'other' };
    if (/^E2E tests/.test(n) || /^Unit tests/.test(n) || n === 'Typecheck' || n === 'Test parts cover the whole suite' || n === 'Build' || /^Help topics/.test(n)) {
        return { phase: 'tests', kind: null };
    }
    if (/^Upload /.test(n) || n === 'Flaky tests in the summary') return { phase: 'cleanup', kind: null };
    return { phase: 'other', kind: null };
}

/** A job's times: wait, preparation by kind, tests, clean-up, steps. */
export function jobTimes(job, runStartedAt) {
    const prep = Object.fromEntries(PREP_KINDS.map((k) => [k, 0]));
    const phases = { prep: 0, tests: 0, cleanup: 0, other: 0 };
    const steps = [];
    for (const st of job.steps ?? []) {
        const c = classifyStep(st.name);
        const s = st.conclusion === 'skipped' ? 0 : sec(st.started_at, st.completed_at);
        steps.push({ name: st.name, phase: c.phase, kind: c.kind, s, conclusion: st.conclusion ?? st.status ?? null });
        if (s == null) continue;
        phases[c.phase] += s;
        if (c.kind) prep[c.kind] += s;
    }
    const started = job.started_at && job.status !== 'queued' ? job.started_at : null;
    const failed = steps.find((st) => st.conclusion === 'failure' || st.conclusion === 'cancelled' || st.conclusion === 'timed_out');
    return {
        wait_s: sec(job.created_at, started),
        since_run_s: sec(runStartedAt, started),
        total_s: sec(started, job.completed_at),
        phases,
        prep,
        steps,
        failed_step: failed ? failed.name : null,
    };
}

const stripAnsi = (t) => String(t ?? '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
// A runner log line: "2026-12-17T00:34:00.3040590Z <text>".
const body = (line) => line.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '');

/**
 * Counts of a Playwright shard's log: planned tests, the list reporter's
 * outcome lines (from its final summary) and the summary step's line.
 */
export function parseE2eLog(text) {
    const lines = stripAnsi(text).split(/\r?\n/).map(body);
    let planned = null;
    let workers = null;
    let shard = null;
    let summaryAt = -1;
    lines.forEach((l, i) => {
        const m = /^Running (\d+) tests? using (\d+) workers?(?:, shard (\d+) of (\d+))?/.exec(l);
        if (m) {
            planned = Number(m[1]);
            workers = Number(m[2]);
            shard = m[3] ? Number(m[3]) : null;
            summaryAt = i;
        }
    });
    const outcomes = { passed: 0, failed: 0, flaky: 0, skipped: 0, did_not_run: 0, interrupted: 0 };
    let sawOutcome = false;
    let duration = null;
    if (summaryAt >= 0) {
        for (const l of lines.slice(summaryAt + 1)) {
            const m = /^ {2}(\d+) (passed|failed|flaky|skipped|did not run|interrupted)(?: \(([\d.]+)(m|s|ms|h)\))?\s*$/.exec(l);
            if (!m) continue;
            sawOutcome = true;
            outcomes[m[2].replace(/ /g, '_')] = Number(m[1]);
            if (m[3]) duration = m[3] + m[4];
        }
    }
    let summary = null;
    for (const l of lines) {
        const m = /^Shard (\d+)\/(\d+): (\d+) passed, (\d+) flaky, (\d+) failed(?:, (\d+) skipped)?, (\d+) s\s*$/.exec(l);
        if (m) {
            summary = {
                shard: Number(m[1]),
                passed: Number(m[3]),
                flaky: Number(m[4]),
                failed: Number(m[5]),
                skipped: m[6] == null ? null : Number(m[6]),
                seconds: Number(m[7]),
            };
        }
    }
    return { planned, workers, shard, outcomes: sawOutcome ? outcomes : null, duration, summary };
}

/** Vitest's final counts: test files and tests, each with its total in brackets. */
export function parseUnitLog(text) {
    const lines = stripAnsi(text).split(/\r?\n/).map(body);
    const counts = (rest) => {
        const m = /^(.*?)\((\d+)\)\s*$/.exec(rest.trim());
        if (!m) return null;
        const parts = {};
        for (const p of m[1].split('|')) {
            const pm = /^\s*(\d+) ([a-z]+)\s*$/.exec(p);
            if (pm) parts[pm[2]] = Number(pm[1]);
        }
        return { parts, total: Number(m[2]) };
    };
    let files = null;
    let tests = null;
    let duration_s = null;
    for (const l of lines) {
        let m = /^\s*Test Files\s+(.*)$/.exec(l);
        if (m) files = counts(m[1]);
        m = /^\s*Tests\s+(\d.*)$/.exec(l);
        if (m) tests = counts(m[1]);
        m = /^\s*Duration\s+([\d.]+)s/.exec(l);
        if (m) duration_s = Number(m[1]);
    }
    return { files, tests, duration_s };
}

const sum = (o) => Object.values(o ?? {}).reduce((a, b) => a + (b ?? 0), 0);

/**
 * How many parts a run had: its test steps say it ("E2E tests (shard 3/12)",
 * "Unit tests (part 1/2)"). One unit job named "unit" is a run from before the
 * parts (unit: 0). Jobs with no such step (all queued): deploy.yml's now.
 */
export function partsOf(jobs) {
    const said = (re) => {
        for (const j of jobs ?? []) for (const s of j.steps ?? []) {
            const m = re.exec(s.name);
            if (m) return Number(m[1]);
        }
        return null;
    };
    const unit = said(/^Unit tests \(part \d+\/(\d+)\)$/);
    const old = (jobs ?? []).some((j) => j.name === 'unit' || (j.steps ?? []).some((s) => s.name === 'Unit tests'));
    return { e2e: said(/^E2E tests \(shard \d+\/(\d+)\)$/) ?? PARTS.e2e, unit: unit ?? (old ? 0 : PARTS.unit) };
}

/** The jobs an attempt must have, by the run's ref (a tag runs no e2e) and its numbers of parts. */
export function expectedJobs(run, parts = PARTS) {
    const tag = run?.event === 'push' && /^v\d/.test(run?.head_branch ?? '');
    const numbered = (name, n) => Array.from({ length: n }, (_, i) => `${name} (${i + 1})`);
    return [...OTHER_JOBS, ...(parts.unit ? numbered('unit', parts.unit) : ['unit']), ...(tag ? [] : numbered('e2e', parts.e2e))];
}

/**
 * One attempt of a run: every expected job (missing ones included) with its
 * times and counts, the e2e totals and the problems found.
 * `logs` maps a job id to its log text, or to null when it could not be read.
 */
export function attemptReport({ run, attempt, runStartedAt, jobs, logs, expectE2e = null }) {
    const problems = [];
    const parts = partsOf(jobs);
    const expected = expectedJobs(run, parts);
    const byName = new Map();
    for (const j of jobs) {
        if (byName.has(j.name)) problems.push(`${j.name}: listed twice in the API answer`);
        byName.set(j.name, j);
    }
    const names = [...new Set([...expected, ...jobs.map((j) => j.name)])];
    const out = [];
    for (const name of names) {
        const j = byName.get(name);
        if (!j) {
            out.push({ name, missing: true });
            problems.push(`${name}: missing from the API answer`);
            continue;
        }
        const t = jobTimes(j, runStartedAt);
        const entry = {
            name,
            id: j.id,
            attempt: j.run_attempt ?? attempt,
            status: j.status,
            conclusion: j.conclusion,
            created_at: j.created_at,
            started_at: j.started_at,
            completed_at: j.completed_at,
            ...t,
            counts: null,
        };
        if (j.status !== 'completed') problems.push(`${name}: ${j.status}, not completed`);
        else if (j.conclusion && !['success', 'skipped'].includes(j.conclusion)) {
            problems.push(`${name}: ${j.conclusion}${t.failed_step ? ` in "${t.failed_step}"` : ''}`);
        }
        const isE2e = /^e2e \(\d+\)$/.test(name);
        if ((isE2e || /^unit( \(\d+\))?$/.test(name)) && j.conclusion !== 'skipped') {
            const log = logs?.has(j.id) ? logs.get(j.id) : undefined;
            if (log === undefined) {
                // --no-logs: counts were not asked for.
            } else if (log === null) {
                problems.push(`${name}: log not readable, no test counts`);
            } else if (isE2e) {
                const c = parseE2eLog(log);
                entry.counts = c;
                const shardNo = Number(/\((\d+)\)/.exec(name)[1]);
                if (c.planned == null) {
                    const testStep = t.steps.find((s) => s.phase === 'tests');
                    problems.push(`${name}: no test counts (tests step ${testStep ? testStep.conclusion : 'missing'})`);
                } else {
                    if (c.shard != null && c.shard !== shardNo) problems.push(`${name}: log says shard ${c.shard}`);
                    if (!c.outcomes) problems.push(`${name}: no outcome lines after "Running ${c.planned} tests"`);
                    else if (sum(c.outcomes) !== c.planned) {
                        problems.push(`${name}: outcomes add up to ${sum(c.outcomes)}, not the ${c.planned} planned`);
                    }
                    if (!c.summary) problems.push(`${name}: no "Shard ${shardNo}/${parts.e2e}" summary line`);
                    else if (c.outcomes) {
                        for (const k of ['passed', 'flaky', 'failed']) {
                            if (c.summary[k] !== c.outcomes[k]) {
                                problems.push(`${name}: summary ${k} ${c.summary[k]} ≠ reporter ${c.outcomes[k]}`);
                            }
                        }
                        if (c.summary.skipped != null && c.summary.skipped !== c.outcomes.skipped) {
                            problems.push(`${name}: summary skipped ${c.summary.skipped} ≠ reporter ${c.outcomes.skipped}`);
                        }
                    }
                }
            } else {
                const c = parseUnitLog(log);
                entry.counts = c;
                if (!c.files || !c.tests) problems.push(`${name}: no "Test Files"/"Tests" lines`);
                else {
                    if (sum(c.files.parts) !== c.files.total) problems.push(`${name}: test files add up to ${sum(c.files.parts)}, not ${c.files.total}`);
                    if (sum(c.tests.parts) !== c.tests.total) problems.push(`${name}: tests add up to ${sum(c.tests.parts)}, not ${c.tests.total}`);
                }
            }
        }
        out.push(entry);
    }

    const shards = out.filter((j) => /^e2e \(\d+\)$/.test(j.name));
    const counted = shards.filter((j) => j.counts?.planned != null);
    const e2e = {
        shards_expected: expected.filter((n) => n.startsWith('e2e')).length,
        shards_with_counts: counted.length,
        planned: counted.reduce((a, j) => a + j.counts.planned, 0),
        outcomes: Object.fromEntries(
            ['passed', 'failed', 'flaky', 'skipped', 'did_not_run', 'interrupted'].map((k) => [k, counted.reduce((a, j) => a + (j.counts.outcomes?.[k] ?? 0), 0)]),
        ),
        complete: false,
    };
    e2e.complete = e2e.shards_expected > 0 && counted.length === e2e.shards_expected;
    if (logs && e2e.shards_expected > 0 && !e2e.complete) {
        problems.push(`e2e: counts from ${counted.length} of ${e2e.shards_expected} shards, the total is incomplete`);
    }
    if (expectE2e != null && e2e.complete && e2e.planned !== expectE2e) {
        problems.push(`e2e: the shards add up to ${e2e.planned} tests, ${expectE2e} expected`);
    }
    const started = shards.map((j) => j.started_at).filter(Boolean).map(Date.parse);
    e2e.start_spread_s = started.length > 1 ? Math.round((Math.max(...started) - Math.min(...started)) / 1000) : null;

    return {
        run_id: run.id,
        attempt,
        head_sha: run.head_sha,
        branch: run.head_branch,
        event: run.event,
        run_started_at: runStartedAt,
        logs_read: Boolean(logs),
        jobs: out,
        e2e,
        problems,
    };
}

/** Seconds per spec file of Playwright JSON reports (every retry counts). */
export function specTimes(reports) {
    const files = new Map();
    const add = (file, test) => {
        const f = files.get(file) ?? { file, tests: 0, results: 0, retries: 0, ms: 0, flaky: 0, failed: 0 };
        f.tests += 1;
        for (const r of test.results ?? []) {
            f.results += 1;
            f.ms += r.duration ?? 0;
            if ((r.retry ?? 0) > 0) f.retries += 1;
        }
        if (test.status === 'flaky') f.flaky += 1;
        if (test.status === 'unexpected') f.failed += 1;
        files.set(file, f);
    };
    const walk = (suite, file) => {
        const here = suite.file ?? file;
        for (const sp of suite.specs ?? []) for (const t of sp.tests ?? []) add(sp.file ?? here, t);
        for (const s of suite.suites ?? []) walk(s, here);
    };
    for (const r of reports) for (const s of r.suites ?? []) walk(s, s.file);
    return [...files.values()].map((f) => ({ ...f, s: Math.round(f.ms / 1000) })).sort((a, b) => b.ms - a.ms);
}

const pad = (v, n) => String(v ?? '–').padStart(n);
const padEnd = (v, n) => String(v ?? '–').padEnd(n);

/** A short table per attempt: the jobs' times, counts and the problems. */
export function formatTable(report) {
    const W = 16;
    const out = [];
    for (const a of report.attempts) {
        out.push(
            `run ${a.run_id} attempt ${a.attempt} · ${a.branch} ${String(a.head_sha ?? '').slice(0, 8)} · ${a.event} · ${a.conclusion ?? '?'} · ${a.workflow_s ?? '–'} s`,
        );
        out.push('  (seconds: wait = created → started, pw_lib = Playwright system libraries within prep)');
        out.push(`  ${padEnd('job', W)} ${pad('wait', 5)} ${pad('prep', 5)} ${pad('pw_lib', 6)} ${pad('tests', 5)} ${pad('clean', 5)} ${pad('other', 5)} ${pad('total', 5)}  ${padEnd('result', 10)}  counts`);
        for (const j of a.jobs) {
            if (j.missing) {
                out.push(`  ${padEnd(j.name, W)} ${' '.repeat(40)}  MISSING`);
                continue;
            }
            if (j.conclusion === 'skipped') {
                out.push(`  ${padEnd(j.name, W)} ${' '.repeat(40)}  skipped`);
                continue;
            }
            let counts = '';
            const c = j.counts;
            if (c?.planned != null) {
                const o = c.outcomes ?? {};
                counts = `${c.planned} planned: ${o.passed ?? '?'} ok, ${o.flaky ?? 0} flaky, ${o.failed ?? 0} failed, ${o.skipped ?? 0} skipped`;
            } else if (c?.tests) {
                counts = `${c.files.total} files, ${c.tests.total} tests (${Object.entries(c.tests.parts).map(([k, v]) => `${v} ${k}`).join(', ')}), ${c.duration_s ?? '?'} s`;
            }
            out.push(
                `  ${padEnd(j.name, W)} ${pad(j.wait_s, 5)} ${pad(j.phases.prep, 5)} ${pad(j.name.startsWith('e2e') ? j.prep.pw_deps : '', 6)} ${pad(j.phases.tests, 5)} ${pad(j.phases.cleanup, 5)} ${pad(j.phases.other, 5)} ${pad(j.total_s, 5)}  ${padEnd(j.conclusion ?? j.status, 10)}  ${counts}`.trimEnd(),
            );
        }
        const e = a.e2e;
        if (e.shards_expected && !a.logs_read) {
            out.push(`  e2e: no test counts (--no-logs); start spread ${e.start_spread_s ?? '–'} s`);
        } else if (e.shards_expected) {
            const o = e.outcomes;
            out.push(
                `  e2e: ${e.planned} tests in ${e.shards_with_counts}/${e.shards_expected} shards (${o.passed} ok, ${o.flaky} flaky, ${o.failed} failed, ${o.skipped} skipped)${e.complete ? '' : ' INCOMPLETE'}; start spread ${e.start_spread_s ?? '–'} s`,
            );
        }
        for (const p of a.problems) out.push(`  ! ${p}`);
        if (a.specs?.length) {
            out.push('  slowest spec files (sum of all attempts, workers overlap):');
            for (const f of a.specs.slice(0, 10)) out.push(`    ${pad(f.s, 5)} s  ${f.tests} tests, ${f.retries} retries  ${f.file}`);
        } else if (a.specs) {
            out.push('  no e2e-report-* artifacts (a run before they were uploaded, or expired)');
        }
        out.push('');
    }
    return out.join('\n');
}

// ---------------------------------------------------------------- CLI

function gh(args, { text = false } = {}) {
    const raw = execFileSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    return text ? raw : JSON.parse(raw);
}

function jobsOf(repo, runId, attempt) {
    const jobs = [];
    for (let page = 1; ; page++) {
        const r = gh(['api', `repos/${repo}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=100&page=${page}`]);
        jobs.push(...r.jobs);
        if (jobs.length >= r.total_count || r.jobs.length === 0) break;
    }
    return jobs;
}

function readLog(repo, jobId) {
    try {
        return gh(['api', '--allow-escape-sequences', `repos/${repo}/actions/jobs/${jobId}/logs`], { text: true });
    } catch {
        return null;
    }
}

function readReports(repo, runId) {
    const dir = mkdtempSync(join(tmpdir(), 'ci-times-'));
    try {
        try {
            execFileSync('gh', ['run', 'download', String(runId), '-R', repo, '-p', 'e2e-report-*', '-D', dir], { stdio: 'ignore' });
        } catch {
            return [];
        }
        const files = [];
        const walk = (d) => {
            for (const n of readdirSync(d)) {
                const p = join(d, n);
                if (statSync(p).isDirectory()) walk(p);
                else if (n.endsWith('.json')) files.push(p);
            }
        };
        walk(dir);
        return files.map((f) => JSON.parse(readFileSync(f, 'utf8')));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function parseArgs(argv) {
    const o = { runs: [], last: null, branch: 'beta', repo: 'ACiDekCZ/strom', json: null, logs: true, specs: false, expectE2e: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        const next = () => {
            if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
            return argv[++i];
        };
        if (a === '--last') o.last = Number(next());
        else if (a === '--branch') o.branch = next();
        else if (a === '--repo') o.repo = next();
        else if (a === '--json') o.json = next();
        else if (a === '--no-logs') o.logs = false;
        else if (a === '--specs') o.specs = true;
        else if (a === '--expect-e2e') o.expectE2e = Number(next());
        else if (/^\d+$/.test(a)) o.runs.push(a);
        else throw new Error(`unknown argument: ${a}`);
    }
    if (!o.runs.length && !o.last) throw new Error('give run ids or --last <n>');
    return o;
}

function main() {
    let o;
    try {
        o = parseArgs(process.argv.slice(2));
    } catch (e) {
        process.stderr.write(`ci-times: ${e.message}\n`);
        process.exit(2);
    }
    const ids = [...o.runs];
    if (o.last) {
        const r = gh(['api', `repos/${o.repo}/actions/workflows/deploy.yml/runs?branch=${encodeURIComponent(o.branch)}&status=completed&per_page=${o.last}`]);
        ids.push(...r.workflow_runs.map((w) => String(w.id)));
    }
    const report = { repo: o.repo, generated_at: new Date().toISOString(), attempts: [] };
    for (const id of ids) {
        const run = gh(['api', `repos/${o.repo}/actions/runs/${id}`]);
        for (let n = 1; n <= (run.run_attempt ?? 1); n++) {
            const at = n === run.run_attempt ? run : gh(['api', `repos/${o.repo}/actions/runs/${id}/attempts/${n}`]);
            const jobs = jobsOf(o.repo, id, n);
            let logs = null;
            if (o.logs) {
                logs = new Map();
                for (const j of jobs) {
                    if ((j.name === 'unit' || /^e2e \(\d+\)$/.test(j.name)) && j.status === 'completed' && j.conclusion !== 'skipped') {
                        logs.set(j.id, readLog(o.repo, j.id));
                    }
                }
            }
            const a = attemptReport({ run: at, attempt: n, runStartedAt: at.run_started_at, jobs, logs, expectE2e: o.expectE2e });
            a.conclusion = at.conclusion;
            a.workflow_s = sec(at.run_started_at, at.updated_at);
            if (o.specs && n === run.run_attempt) a.specs = specTimes(readReports(o.repo, id));
            report.attempts.push(a);
        }
    }
    if (o.json && o.json !== '-') writeFileSync(o.json, JSON.stringify(report, null, 2) + '\n');
    if (o.json === '-') process.stdout.write(JSON.stringify(report, null, 2) + '\n');
    else process.stdout.write(formatTable(report) + '\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
