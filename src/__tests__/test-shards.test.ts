import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    diskFiles,
    e2eSeconds,
    fileWork,
    isTestFile,
    fitSeconds,
    machineSpeeds,
    medianSeconds,
    parseWeights,
    partsProblems,
    plan,
    REFRESH,
    staleWarning,
    SUITES,
    unitSeconds,
    WEIGHTS_FILE,
    workflowParts,
} from '../../scripts/test-shards.mjs';

// The parts of the suite on GitHub (scripts/test-shards.mjs, deploy.yml, plan
// B083): every test file in exactly one part, whatever the weights say. What
// the parts really run, test by test, is checked on CI by
// `test-shards.mjs --check` (the typecheck job).

const ROOT = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const yml = read('.github/workflows/deploy.yml');
const weights = parseWeights(read(WEIGHTS_FILE));
const parts = workflowParts(yml);

describe('test-shards: the parts of deploy.yml', () => {
    for (const suite of SUITES) {
        it(`${suite}: each file on the disk is in one part, and the parts end near each other`, () => {
            const files = diskFiles(suite);
            expect(files.length).toBeGreaterThan(500);
            const p = plan(files, parts[suite], weights[suite]);
            expect(p).toHaveLength(parts[suite]);
            expect(partsProblems(p, files)).toEqual([]);
            const { work } = fileWork(files, weights[suite]);
            const loads = p.map((fs) => fs.reduce((a, f) => a + work.get(f)!, 0));
            // No part is longer than the shortest by more than one file.
            expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(Math.max(...work.values()));
        });
    }

    it('this very file is a unit test, and the specs only a computer can run are in no part', () => {
        expect(diskFiles('unit')).toContain('src/__tests__/test-shards.test.ts');
        expect(diskFiles('e2e')).toContain('e2e/smoke.spec.ts');
        expect(isTestFile('e2e', 'e2e/mobile-webkit.spec.ts')).toBe(false);
        expect(isTestFile('e2e', 'e2e/helpers.ts')).toBe(false);
        expect(isTestFile('unit', 'src/strings.test.ts')).toBe(false);
    });

    it('the numbers in the workflow must agree', () => {
        expect(parts).toEqual({ e2e: 12, unit: 2 });
        expect(() => workflowParts(yml.replace('e2e ${{ matrix.shard }}/12', 'e2e ${{ matrix.shard }}/8'))).toThrow('the e2e job has 12 parts and says');
        expect(() => workflowParts(yml.replace('shard: [1, 2]', 'shard: [1, 3]'))).toThrow("unit job's matrix is not 1..n");
        expect(yml).toContain('run: node scripts/test-shards.mjs --check');
        expect(yml).not.toContain('--shard=');
    });
});

describe('test-shards: the plan', () => {
    it('splits by time, the longest first, the same every time', () => {
        const w = { a: 10, b: 6, c: 5, d: 4, e: 1 };
        expect(plan(['e', 'd', 'c', 'b', 'a'], 2, w)).toEqual([['a', 'd'], ['b', 'c', 'e']]);
        expect(plan(['a', 'b', 'c', 'd', 'e'], 2, w)).toEqual([['a', 'd'], ['b', 'c', 'e']]);
    });

    it('ignores the weight of a file that is gone', () => {
        const p = plan(['a', 'b'], 2, { a: 1, b: 1, gone: 500 });
        expect(p.flat().sort()).toEqual(['a', 'b']);
    });

    it('runs a new file always, counted as a slow one', () => {
        const old = Array.from({ length: 10 }, (_, i) => `f${i}`);
        const w = Object.fromEntries(old.map((f, i) => [f, i + 1]));
        const files = [...old, 'new', 'constructor'];
        const { work, unknown } = fileWork(files, w);
        expect(unknown).toEqual(['new', 'constructor']);
        expect(work.get('new')).toBe(100);
        expect(partsProblems(plan(files, 3, w), files)).toEqual([]);
    });

    it('with no weights, or with files of no time, the parts are as many files each', () => {
        const files = Array.from({ length: 10 }, (_, i) => `f${i}`);
        expect(plan(files, 5, {}).map((p) => p.length)).toEqual([2, 2, 2, 2, 2]);
        expect(plan(files, 5, Object.fromEntries(files.map((f) => [f, 0]))).map((p) => p.length)).toEqual([2, 2, 2, 2, 2]);
    });

    it('refuses a part with no file: the runner would run everything', () => {
        expect(() => plan(['a'], 2, {})).toThrow('too few');
        expect(() => plan(['a'], 0, {})).toThrow('not a number of parts');
    });

    it('finds what is missing, repeated or foreign', () => {
        expect(partsProblems([['a'], ['b']], ['a', 'b'])).toEqual([]);
        expect(partsProblems([['a', 'x'], ['a']], ['a', 'b'])).toEqual(['1 in no part: b', '1 in more than one part: a', '1 not of the suite: x']);
    });

    it('warns about old weights with the command that renews them', () => {
        const files = Array.from({ length: 100 }, (_, i) => `f${i}`);
        const w = Object.fromEntries(files.slice(5).map((f) => [f, 1]));
        expect(staleWarning('e2e', files, w)).toBeNull();
        delete w.f5;
        expect(staleWarning('e2e', files, w)).toContain('6 of 100 e2e files have no measured time');
        expect(staleWarning('e2e', files, w)).toContain(REFRESH);
    });
});

describe('test-shards: the weights', () => {
    it('refuses anything but seconds', () => {
        expect(() => parseWeights('{"e2e":{"a":"1"},"unit":{}}')).toThrow('the weight of a is not seconds');
        expect(() => parseWeights('{"e2e":{}}')).toThrow('no unit');
    });

    it('e2e: the last attempt of each test, to the spec that was run', () => {
        const report = {
            suites: [{
                file: 'a.spec.ts',
                specs: [{ file: 'shared.ts', tests: [{ results: [{ duration: 30000 }, { duration: 2000 }] }] }],
                suites: [{ file: 'shared.ts', specs: [{ tests: [{ results: [{ duration: 500 }] }] }] }],
            }],
        };
        expect(e2eSeconds([report])).toEqual({ 'e2e/a.spec.ts': 2.5 });
    });

    it('unit: the file\'s tests and its share of the imports, from the parts\' logs', () => {
        const at = '2026-12-25T03:25:36.4526586Z ';
        const one = `${at} \x1b[32m✓\x1b[39m src/__tests__/a.test.ts (59 tests) 519ms\n${at}     ✓ a slow test 400ms\n${at} Duration  9s (transform 1s, setup 0ms, import 4.00s, tests 1s)\n`;
        const two = `${at} ✓ src/x/__tests__/b.test.ts (3 tests | 1 skipped) 2s\n${at} Duration  9s (transform 1s, setup 0ms, import 2.00s, tests 1s)\n`;
        expect(unitSeconds([one, two])).toEqual({ 'src/__tests__/a.test.ts': 3.519, 'src/x/__tests__/b.test.ts': 5 });
    });

    it('several runs: the median of a file', () => {
        expect(medianSeconds([{ a: 1, b: 1 }, { a: 9 }, { a: 2, b: 2 }])).toEqual({ a: 2, b: 1.5 });
    });

    it('a unit file that shares its modules has a small share of the imports, in a log with projects and in one from before', () => {
        const shared = new Set(['src/__tests__/a.test.ts']);
        const log = (own: string, sh: string, imports: string) => [
            ` ✓ ${sh}src/__tests__/a.test.ts (3 tests) 1000ms`,
            ` ✓ ${own}src/__tests__/b.test.ts (1 test) 2000ms`,
            `   Duration 9s (transform 1s, setup 0ms, import ${imports}, tests 3s, environment 0ms)`,
        ].join('\n');
        const got = unitSeconds([log('|own| ', '|shared| ', '11s')], shared);
        expect(got['src/__tests__/a.test.ts']).toBeCloseTo(2);
        expect(got['src/__tests__/b.test.ts']).toBeCloseTo(12);
        const old = unitSeconds([log('', '', '20s')], shared);
        expect(old['src/__tests__/a.test.ts']).toBeCloseTo(2);
        expect(old['src/__tests__/b.test.ts']).toBeCloseTo(12);
    });

    it("several runs: a file's time without the speed of the machine it met; a slow machine makes none of its files longer", () => {
        const took: Record<string, number> = { a: 40, b: 10, c: 20, d: 30, e: 5 };
        const on = (speed: number, files: string) => Object.fromEntries([...files].map((f) => [f, took[f] * speed]));
        const parts = [on(1, 'ab'), on(1, 'cd'), on(2, 'ac'), on(1, 'bd'), on(1, 'ad'), on(0.5, 'bce')];
        const w = fitSeconds(parts);
        expect(Object.keys(w).sort()).toEqual(Object.keys(took));
        // The same proportions as the files' true times, whatever the machines were (weights are tenths of a second).
        for (const f of Object.keys(took)) expect(Math.abs(w[f] / w.a / (took[f] / took.a) - 1)).toBeLessThan(0.02);
        const speed = machineSpeeds(parts);
        expect(speed[2] / speed[0]).toBeCloseTo(2, 1);
        expect(speed[5] / speed[0]).toBeCloseTo(0.5, 1);
        expect(fitSeconds([])).toEqual({});
        // One run alone tells nothing apart: its times as they are.
        expect(fitSeconds([on(1, 'ab'), on(1, 'cd')])).toEqual({ a: 40, b: 10, c: 20, d: 30 });
    });
});
