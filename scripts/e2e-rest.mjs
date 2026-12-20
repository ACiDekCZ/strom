#!/usr/bin/env node
// The second phase of a quick e2e run: the touched specs without their @smoke
// tests, which the first phase (`--grep @smoke` over the whole suite, same
// build and config) already ran.
//
//   node scripts/e2e-rest.mjs <spec...>
//
// exit 0: tests are left, run `npx playwright test --grep-invert @smoke <spec...>`
// exit 3: nothing is left: every test of these specs is @smoke and ran already
// exit 1: the specs cannot be trusted: a missing file, a spec that does not
//         load (an import error), a spec with no test collected, or a
//         collection that does not add up
//
// A bare `--grep-invert @smoke` over specs that hold only @smoke tests (e.g.
// e2e/smoke.spec.ts, e2e/research-clean-profile.spec.ts) ends in Playwright's
// "No tests found", and `--pass-with-no-tests` would hide a mistyped path as
// well. So both collections are listed (`--list`, no browser, no server) and
// the phase is skipped only when they prove it may be.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every test of a Playwright JSON report (from `--list`): one entry per spec and project. */
export function collectTests(report) {
    const out = [];
    const rootDir = report?.config?.rootDir ?? '';
    // The top suites are the files; a describe below adds its title. A test
    // belongs to the spec file of its top suite: a spec may define its tests
    // in an imported module (timeline-detail-scroll.spec.ts calls
    // detailScrollTests() from timeline-detail-scroll.ts), and then spec.file
    // is that module, not the spec that was asked for.
    const walk = (suite, path, top) => {
        for (const spec of suite.specs ?? []) {
            const file = join(rootDir, top ?? spec.file);
            for (const t of spec.tests ?? []) {
                const title = [...path, spec.title].join(' › ');
                out.push({ id: `${t.projectName} › ${spec.file}:${spec.line}:${spec.column} › ${title}`, file, project: t.projectName, title });
            }
        }
        for (const child of suite.suites ?? []) walk(child, [...path, child.title], top);
    };
    for (const suite of report?.suites ?? []) walk(suite, [], suite.file);
    return out;
}

/**
 * Decides the second phase from the collection of the specs (`full`) and the
 * same collection with `--grep-invert @smoke` (`rest`), both Playwright JSON
 * reports of `--list`. `specs` are absolute paths.
 * Returns { action: 'run' | 'skip' | 'fail', problems, rest, smoke }.
 */
export function planRest(specs, full, rest) {
    const problems = [];
    for (const r of [full, rest]) {
        for (const e of r?.errors ?? []) problems.push(`does not load: ${String(e.message ?? e).split('\n')[0]}`);
    }
    const all = collectTests(full);
    const left = collectTests(rest);
    for (const spec of specs) {
        if (!all.some((t) => t.file === spec)) problems.push(`no test collected from ${spec}`);
    }
    const ids = new Set(all.map((t) => t.id));
    for (const t of left) {
        if (!ids.has(t.id)) problems.push(`collected only without @smoke, not in the whole collection: ${t.id}`);
    }
    for (const t of [...all, ...left]) {
        if (!specs.includes(t.file)) problems.push(`a test from a spec not asked for: ${t.id}`);
    }
    const leftIds = new Set(left.map((t) => t.id));
    const smoke = all.filter((t) => !leftIds.has(t.id)).map((t) => t.id);
    if (problems.length) return { action: 'fail', problems, rest: left.map((t) => t.id), smoke };
    return { action: left.length ? 'run' : 'skip', problems, rest: left.map((t) => t.id), smoke };
}

function list(specs, extra) {
    const r = spawnSync('npx', ['playwright', 'test', '--list', '--reporter=json', ...extra, ...specs], {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
    });
    let report = null;
    try {
        report = JSON.parse(r.stdout);
    } catch {
        report = null;
    }
    return { status: r.status, report, stderr: r.stderr ?? '' };
}

function main(args) {
    if (!args.length) {
        console.error('e2e-rest: no spec given');
        return 1;
    }
    const specs = args.map((a) => resolve(a));
    const missing = args.filter((a, i) => !existsSync(specs[i]) || !statSync(specs[i]).isFile());
    if (missing.length) {
        console.error(`e2e-rest: spec not found: ${missing.join(' ')}`);
        return 1;
    }
    const full = list(args, []);
    const rest = list(args, ['--grep-invert', '@smoke', '--pass-with-no-tests']);
    for (const [name, l] of [['the specs', full], ['the specs without @smoke', rest]]) {
        if (l.status !== 0 || !l.report) {
            console.error(`e2e-rest: listing ${name} failed (code ${l.status})`);
            for (const e of l.report?.errors ?? []) console.error(`    ${String(e.message ?? e).split('\n')[0]}`);
            if (!l.report && l.stderr) console.error(l.stderr.trim().split('\n').slice(0, 20).join('\n'));
            return 1;
        }
    }
    const plan = planRest(specs, full.report, rest.report);
    if (plan.action === 'fail') {
        console.error('e2e-rest: the collection cannot be trusted:');
        for (const p of plan.problems) console.error(`    ${p}`);
        return 1;
    }
    if (plan.action === 'skip') {
        console.log(`e2e-rest: all ${plan.smoke.length} test(s) of these specs are @smoke and ran above: nothing left`);
        return 3;
    }
    console.log(`e2e-rest: ${plan.rest.length} test(s) left, ${plan.smoke.length} @smoke ran above`);
    return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exit(main(process.argv.slice(2)));
}
