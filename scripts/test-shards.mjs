#!/usr/bin/env node
// Which test files each part of the suite runs on GitHub (deploy.yml): the
// browser suite (e2e, 12 parts) and the unit tests (unit, 2 parts), split by
// the time the files took there, not by their number as `--shard` does.
//
//   node scripts/test-shards.mjs e2e 3/12       the files of part 3, one a line
//   node scripts/test-shards.mjs --plan e2e 12  every part: files, work, minutes
//   node scripts/test-shards.mjs --check        what the parts would really run
//                                               against the whole suite, listed by
//                                               Playwright and Vitest themselves;
//                                               the numbers of parts are deploy.yml's
//   node scripts/test-shards.mjs --weights --last 10
//                                               scripts/test-weights.json anew from
//                                               the last green runs (or their ids),
//                                               without the speed of their machines
//                                               (gh, read only; the reports are kept
//                                               7 days)
//
// The longest file first, each to the part with the least work so far (ties:
// the lower part), so the same commit gives the same plan on every runner.
// The files come from the disk, the weights only place them: a file with no
// weight (a new one) always runs, a weight with no file is ignored. A new file
// counts as a slow one (NEW_FILE of the known files are faster): counted as
// the median, a batch of new files lands in one part and makes it the longest.
//
// Both suites run a file's tests side by side (Playwright: fullyParallel), so
// a part takes about its work divided by its workers.
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { collectTests } from './e2e-rest.mjs';
import { sharedUnitFiles } from './unit-shared.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const WEIGHTS_FILE = 'scripts/test-weights.json';
export const REFRESH = 'node scripts/test-shards.mjs --weights --last 10';
export const SUITES = ['e2e', 'unit'];

/** Specs that only a computer can run; playwright.config.ts says why and leaves them out on CI. */
export const LOCAL_ONLY_SPECS = ['mobile-webkit.spec.ts', 'research-real-bridge.spec.ts', 'decide-real-bridge.spec.ts'];

/** The share of the known files a new file is counted as slower than. */
export const NEW_FILE = 0.9;
/** More files without a weight than this share: the plan is a guess, CI warns. */
export const STALE_SHARE = 0.05;
/** Tests at a time in one part, for --plan's minutes: Playwright's workers on CI; what Vitest reaches on 4 vCPUs. */
const AT_ONCE = { e2e: 3, unit: 2.7 };

/** Whether a path (from the repo's root, with /) is a test file CI runs in this suite. */
export function isTestFile(suite, path) {
    if (suite === 'unit') return /^src\/(.+\/)?__tests__\/.+\.test\.ts$/.test(path);
    return /^e2e\/.+\.(spec|test)\.ts$/.test(path) && !LOCAL_ONLY_SPECS.includes(path.split('/').pop());
}

/** The suite's test files on the disk, sorted. */
export function diskFiles(suite, root = ROOT) {
    const out = [];
    const walk = (rel) => {
        for (const e of readdirSync(join(root, rel), { withFileTypes: true })) {
            const p = `${rel}/${e.name}`;
            if (e.isDirectory()) {
                if (e.name !== 'node_modules') walk(p);
            } else if (isTestFile(suite, p)) out.push(p);
        }
    };
    walk(suite === 'unit' ? 'src' : 'e2e');
    return out.sort();
}

/** Weights from their JSON ({ e2e: { file: seconds }, unit: … }); anything else is refused. */
export function parseWeights(text) {
    const j = JSON.parse(text);
    const out = {};
    for (const suite of SUITES) {
        const w = j?.[suite];
        if (!w || typeof w !== 'object' || Array.isArray(w)) throw new Error(`the weights have no ${suite}`);
        for (const [f, s] of Object.entries(w)) {
            if (typeof s !== 'number' || !Number.isFinite(s) || s < 0) throw new Error(`the weight of ${f} is not seconds: ${JSON.stringify(s)}`);
        }
        out[suite] = w;
    }
    return out;
}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
// Tenths of a second as integers: the sums are the same on every machine.
const tenths = (s) => Math.round(s * 10);

/** Each file's work in tenths of a second, and which files have no weight. */
export function fileWork(files, weights) {
    const known = files.filter((f) => has(weights, f)).map((f) => tenths(weights[f])).sort((a, b) => a - b);
    const fallback = known.length ? known[Math.min(known.length - 1, Math.floor(known.length * NEW_FILE))] : 10;
    return {
        work: new Map(files.map((f) => [f, has(weights, f) ? tenths(weights[f]) : fallback])),
        unknown: files.filter((f) => !has(weights, f)),
        fallback,
    };
}

/** The parts' files (part i at index i-1, each sorted). Refuses a part with no file: the runner would take that for "all". */
export function plan(files, n, weights) {
    if (!Number.isInteger(n) || n < 1) throw new Error(`not a number of parts: ${n}`);
    const all = [...new Set(files)].sort();
    if (all.length < n) throw new Error(`${all.length} files are too few for ${n} parts`);
    const { work } = fileWork(all, weights);
    const parts = Array.from({ length: n }, () => ({ files: [], load: 0 }));
    // The sort is stable: files of the same work stay in the order of their names.
    for (const f of [...all].sort((a, b) => work.get(b) - work.get(a))) {
        // By work, then by files: files of no measurable time spread too.
        let to = parts[0];
        for (const p of parts) if (p.load < to.load || (p.load === to.load && p.files.length < to.files.length)) to = p;
        to.files.push(f);
        to.load += work.get(f);
    }
    return parts.map((p) => p.files.sort());
}

/** What is wrong with parts of anything (files, tests) against the whole: missing, repeated, foreign. */
export function partsProblems(parts, whole) {
    const count = new Map();
    for (const p of parts) for (const x of p) count.set(x, (count.get(x) ?? 0) + 1);
    const all = new Set(whole);
    const some = (xs) => xs.slice(0, 5).join('; ') + (xs.length > 5 ? `; … ${xs.length - 5} more` : '');
    const problems = [];
    const add = (what, xs) => xs.length && problems.push(`${xs.length} ${what}: ${some(xs)}`);
    add('in no part', [...all].filter((x) => !count.has(x)));
    add('in more than one part', [...count].filter(([, c]) => c > 1).map(([x]) => x));
    add('not of the suite', [...count.keys()].filter((x) => !all.has(x)));
    return problems;
}

/** The warning about weights grown old, or null. */
export function staleWarning(suite, files, weights) {
    const { unknown } = fileWork(files, weights);
    if (unknown.length <= files.length * STALE_SHARE) return null;
    return `${unknown.length} of ${files.length} ${suite} files have no measured time, the parts may end far apart. Renew: ${REFRESH}`;
}

/** The numbers of parts the workflow runs: its matrices must be 1..n and its commands must say the same n. */
export function workflowParts(yml) {
    const out = {};
    for (const suite of SUITES) {
        const job = new RegExp(`^  ${suite}:\\n((?:(?:    .*)?\\n)+)`, 'm').exec(yml)?.[1] ?? '';
        const matrix = /^ {8}shard: \[([\d, ]+)\]$/m.exec(job)?.[1].split(',').map(Number) ?? [];
        const said = [...job.matchAll(/matrix\.shard \}\}\/(\d+)/g)].map((m) => Number(m[1]));
        const n = matrix.length;
        if (!n || matrix.some((x, i) => x !== i + 1)) throw new Error(`deploy.yml: the ${suite} job's matrix is not 1..n`);
        if (!said.length || said.some((x) => x !== n)) throw new Error(`deploy.yml: the ${suite} job has ${n} parts and says ${said.join(', ')}`);
        out[suite] = n;
    }
    return out;
}

// ---------------------------------------------------------------- weights

/**
 * Seconds per spec file of one run's Playwright JSON reports: each test's last
 * attempt, so a flake's timed-out first try does not count. A test belongs to
 * the file of its top suite (a spec may define its tests in another module).
 */
export function e2eSeconds(reports) {
    const ms = {};
    const walk = (suite, file) => {
        for (const sp of suite.specs ?? []) for (const t of sp.tests ?? []) ms[file] = (ms[file] ?? 0) + (t.results?.at(-1)?.duration ?? 0);
        for (const s of suite.suites ?? []) walk(s, file);
    };
    for (const r of reports) for (const s of r.suites ?? []) walk(s, `e2e/${s.file}`);
    return Object.fromEntries(Object.entries(ms).map(([f, v]) => [f, v / 1000]));
}

/** What reading the app's modules costs a file that shares them (vitest.config.ts, project "shared") against one of its own. */
export const SHARED_IMPORT = 0.1;

/**
 * Seconds per test file of Vitest logs: the file's tests, and the imports
 * (over half of the work, printed only as a sum) in shares, a file that shares
 * its modules a small one. `shared`: such files today; a log from before they
 * shared says no projects, there each file had read its modules itself.
 */
export function unitSeconds(logs, shared = new Set()) {
    const tests = {};
    let imports = 0;
    let projects = false;
    for (const log of logs) {
        for (const line of log.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/)) {
            const m = / [✓❯] +(\|?\w+\|? +)?(src\/\S+\.test\.ts) \(\d+ tests?(?: \|[^)]*)?\)(?: ([\d.]+)(ms|s))?/.exec(line);
            if (m) tests[m[2]] = m[3] ? Number(m[3]) / (m[4] === 'ms' ? 1000 : 1) : 0;
            if (m?.[1]) projects = true;
            const d = / Duration .*\bimport ([\d.]+)(ms|s)/.exec(line);
            if (d) imports += Number(d[1]) / (d[2] === 'ms' ? 1000 : 1);
        }
    }
    const share = (f) => (shared.has(f) ? SHARED_IMPORT : 1);
    const files = Object.keys(tests);
    const one = imports / (projects ? files.reduce((n, f) => n + share(f), 0) : files.length);
    return Object.fromEntries(Object.entries(tests).map(([f, s]) => [f, s + one * share(f)]));
}

/** One weight per file from several measurements: the median. */
export function medianSeconds(runs) {
    const out = {};
    for (const f of [...new Set(runs.flatMap((r) => Object.keys(r)))].sort()) {
        const v = runs.filter((r) => has(r, f)).map((r) => r[f]).sort((a, b) => a - b);
        const mid = v.length >> 1;
        out[f] = tenths(v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2) / 10;
    }
    return out;
}

const middle = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * How slow the machine of each part was (1: the middle one). GitHub's runners
 * differ up to twice in speed, so a part's times say as much of its runner as
 * of its files. A machine's speed is what its files took against the same
 * files elsewhere, a file's time the median of its times each at that speed;
 * the two are found by turns.
 */
export function machineSpeeds(parts) {
    let speed = parts.map(() => 1);
    for (let round = 0; round < 40; round++) {
        const times = new Map();
        parts.forEach((p, i) => {
            for (const [f, t] of Object.entries(p)) times.set(f, [...(times.get(f) ?? []), t / speed[i]]);
        });
        const usual = new Map([...times].map(([f, ts]) => [f, middle(ts)]));
        speed = parts.map((p, i) => {
            // Files under a second tell more of the start of a process than of the machine.
            const ratios = Object.entries(p).filter(([f, t]) => t > 1 && usual.get(f) > 0).map(([f, t]) => t / usual.get(f));
            return ratios.length ? middle(ratios) : speed[i];
        });
        const mean = Math.exp(speed.reduce((a, x) => a + Math.log(x), 0) / (speed.length || 1));
        speed = speed.map((x) => x / mean);
    }
    return speed;
}

/** One weight per file from the parts of several runs, without the speed of the machines they ran on. */
export function fitSeconds(parts) {
    const speed = machineSpeeds(parts);
    return medianSeconds(parts.map((p, i) => Object.fromEntries(Object.entries(p).map(([f, t]) => [f, t / speed[i]]))));
}

const REPO = 'ACiDekCZ/strom';
const run = promisify(execFile);
const gh = async (args) => (await run('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })).stdout;

/** The seconds per file of each part of one green run. */
async function readRun(id, shared) {
    const jobs = JSON.parse(await gh(['api', `repos/${REPO}/actions/runs/${id}/jobs?per_page=100`])).jobs;
    const mine = jobs.filter((j) => /^(e2e|unit)\b/.test(j.name));
    const bad = mine.filter((j) => j.conclusion !== 'success').map((j) => j.name);
    const e2eJobs = mine.filter((j) => j.name.startsWith('e2e')).length;
    if (bad.length || !e2eJobs) throw new Error(`run ${id} is not a green run of the whole suite${bad.length ? `: ${bad.join(', ')}` : ''}`);
    const dir = mkdtempSync(join(tmpdir(), 'test-weights-'));
    try {
        await gh(['run', 'download', String(id), '-R', REPO, '-p', 'e2e-report-*', '-D', dir]);
        const reports = readdirSync(dir).map((d) => JSON.parse(readFileSync(join(dir, d, 'e2e-results.json'), 'utf8')));
        if (reports.length !== e2eJobs) throw new Error(`run ${id}: ${reports.length} reports of ${e2eJobs} e2e parts`);
        const unit = mine.filter((j) => j.name.startsWith('unit'));
        const logs = await Promise.all(unit.map((j) => gh(['api', '--allow-escape-sequences', `repos/${REPO}/actions/jobs/${j.id}/logs`])));
        return { e2e: reports.map((r) => e2eSeconds([r])), unit: logs.map((l) => unitSeconds([l], shared)) };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The ids of the last n green runs of the workflow (any branch). */
async function lastRuns(n) {
    return JSON.parse(await gh(['api', `repos/${REPO}/actions/workflows/deploy.yml/runs?status=success&per_page=${n}`])).workflow_runs.map((r) => String(r.id));
}

/** Of the runs named every one must be readable; of the last ones an incomplete or too old one is left out and said. */
async function writeWeights(ids, leaveOut) {
    const shared = new Set(sharedUnitFiles(ROOT));
    const runs = [];
    const waiting = [...ids];
    const worker = async () => {
        for (let id = waiting.shift(); id; id = waiting.shift()) {
            try {
                runs.push(await readRun(id, shared));
            } catch (e) {
                if (!leaveOut) throw e;
                process.stderr.write(`run ${id} left out: ${e.message.split('\n')[0]}\n`);
            }
        }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!runs.length) throw new Error('no run with its times');
    const out = {};
    for (const suite of SUITES) {
        const files = new Set(diskFiles(suite));
        const parts = runs.flatMap((r) => r[suite]);
        const speed = machineSpeeds(parts);
        const all = fitSeconds(parts);
        out[suite] = Object.fromEntries(Object.entries(all).filter(([f]) => files.has(f)));
        process.stderr.write(`${suite}: ${Object.keys(out[suite]).length} of ${files.size} files measured in ${runs.length} runs, `
            + `machines ${Math.min(...speed).toFixed(2)} to ${Math.max(...speed).toFixed(2)}\n`);
    }
    writeFileSync(join(ROOT, WEIGHTS_FILE), `${JSON.stringify(out, null, 1)}\n`);
}

// ---------------------------------------------------------------- check

/**
 * What the runner itself would run, given these files (none: everything): e2e
 * tests, unit files. Through a file: Playwright exits before a pipe is empty.
 */
async function listed(suite, files, out) {
    const env = { ...process.env, CI: '1', PLAYWRIGHT_JSON_OUTPUT_FILE: out };
    const args = suite === 'unit'
        ? ['vitest', 'list', '--filesOnly', `--json=${out}`, ...files]
        : ['playwright', 'test', '--list', '--reporter=json', ...files];
    await run('npx', args, { cwd: ROOT, env, maxBuffer: 256 * 1024 * 1024 });
    const json = JSON.parse(readFileSync(out, 'utf8'));
    if (suite === 'unit') return json.map((x) => relative(ROOT, x.file));
    if (json.errors?.length) throw new Error(`Playwright does not load the specs: ${json.errors[0].message}`);
    // With the spec that was run: two specs may take the same tests from one module.
    return collectTests(json).map((t) => `${relative(ROOT, t.file)} › ${t.id}`);
}

async function check() {
    const parts = workflowParts(readFileSync(join(ROOT, '.github/workflows/deploy.yml'), 'utf8'));
    const weights = readWeights();
    const dir = mkdtempSync(join(tmpdir(), 'test-parts-'));
    let wrong = false;
    try {
        for (const suite of SUITES) {
            const n = parts[suite];
            const jobs = [[], ...plan(diskFiles(suite), n, weights[suite])];
            const got = new Array(jobs.length);
            let next = 0;
            const worker = async () => {
                while (next < jobs.length) {
                    const i = next++;
                    got[i] = await listed(suite, jobs[i], join(dir, `${suite}-${i}.json`));
                }
            };
            // The whole suite first, alone: it fills Playwright's cache of compiled files. Playwright writes the cache
            // in place, so with several starting on an empty one (CI) a run could read a file another had half written.
            got[0] = await listed(suite, jobs[0], join(dir, `${suite}-0.json`));
            next = 1;
            await Promise.all([worker(), worker(), worker(), worker()]);
            const [whole, ...pieces] = got;
            const problems = partsProblems(pieces, whole);
            if (!whole.length) problems.push('the suite is empty');
            const what = suite === 'unit' ? 'files' : 'tests';
            process.stdout.write(`${suite}: ${whole.length} ${what}, ${n} parts of ${pieces.map((p) => p.length).join(', ')} ${what}: ${problems.length ? 'WRONG' : 'each in one part'}\n`);
            for (const p of problems) process.stdout.write(`::error title=Parts of the ${suite} tests::${p}\n`);
            const old = staleWarning(suite, diskFiles(suite), weights[suite]);
            if (old) process.stdout.write(`::warning title=Times of the ${suite} tests::${old}\n`);
            wrong ||= problems.length > 0;
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
    if (wrong) process.exitCode = 1;
}

// ---------------------------------------------------------------- CLI

function readWeights() {
    return parseWeights(readFileSync(join(ROOT, WEIGHTS_FILE), 'utf8'));
}

function printPlan(suite, n) {
    const w = readWeights()[suite];
    const files = diskFiles(suite);
    const { work, unknown, fallback } = fileWork(files, w);
    plan(files, n, w).forEach((p, i) => {
        const s = p.reduce((a, f) => a + work.get(f), 0) / 10;
        process.stdout.write(`${i + 1}\t${p.length} files\t${Math.round(s)} s of work\t~${(s / AT_ONCE[suite] / 60).toFixed(1)} min\n`);
    });
    process.stdout.write(`no weight: ${unknown.length} of ${files.length} files (each counts as ${fallback / 10} s)\n`);
}

const USAGE = 'usage: node scripts/test-shards.mjs e2e|unit <i>/<n> | --plan e2e|unit <n> | --check | --weights --last <n> | --weights <run-id...>';

async function main(argv) {
    const [a, b, c] = argv;
    const part = /^(\d+)\/(\d+)$/.exec(b ?? '');
    if (SUITES.includes(a) && part && argv.length === 2) {
        const [i, n] = [Number(part[1]), Number(part[2])];
        if (i < 1 || i > n) throw new Error(`no part ${b}`);
        process.stdout.write(plan(diskFiles(a), n, readWeights()[a])[i - 1].map((f) => `${f}\n`).join(''));
    } else if (a === '--plan' && SUITES.includes(b) && /^\d+$/.test(c ?? '')) printPlan(b, Number(c));
    else if (a === '--check' && argv.length === 1) await check();
    else if (a === '--weights' && b === '--last' && /^([1-9]|[1-4]\d|50)$/.test(c ?? '') && argv.length === 3) await writeWeights(await lastRuns(Number(c)), true);
    else if (a === '--weights' && argv.length > 1 && argv.slice(1).every((x) => /^\d+$/.test(x))) await writeWeights(argv.slice(1), false);
    else throw new Error(USAGE);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2)).catch((e) => {
        process.stderr.write(`test-shards: ${e.message}\n`);
        process.exit(1);
    });
}
