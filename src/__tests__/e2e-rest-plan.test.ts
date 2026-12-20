import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectTests, planRest } from '../../scripts/e2e-rest.mjs';

// The second phase of a quick e2e run (scripts/e2e.sh --quick / --rest): the
// touched specs without their @smoke tests. Only @smoke tests left out must
// skip it; a wrong path, a spec that does not load or collects nothing must
// fail, never pass as "nothing to run" (plan B083 package 01).

const ROOT = '/repo/e2e';
interface Spec { title: string; file: string; line: number; tags?: string[]; projects: string[] }
interface Suite { title: string; file: string; specs: Spec[]; suites?: Suite[] }

function test(file: string, line: number, title: string, projects: string[], tags: string[] = []): Spec {
    return { title, file, line, tags, projects };
}

function report(suites: Suite[], errors: { message: string }[] = []) {
    const toJson = (s: Suite): unknown => ({
        title: s.title,
        file: s.file,
        line: 0,
        column: 0,
        specs: s.specs.map((sp) => ({
            title: sp.title,
            file: sp.file,
            line: sp.line,
            column: 1,
            tags: sp.tags,
            id: `${sp.file}-${sp.line}`,
            tests: sp.projects.map((p) => ({ projectId: p, projectName: p, results: [], status: 'skipped' })),
        })),
        suites: (s.suites ?? []).map(toJson),
    });
    return { config: { rootDir: ROOT }, suites: suites.map(toJson), errors };
}

/** What --grep-invert @smoke keeps of a suite (the tag or the title). */
function withoutSmoke(suites: Suite[]): Suite[] {
    const keep = (s: Suite): Suite => ({
        ...s,
        specs: s.specs.filter((sp) => !sp.tags?.includes('smoke') && !sp.title.includes('@smoke')),
        suites: (s.suites ?? []).map(keep),
    });
    const has = (s: Suite): boolean => s.specs.length > 0 || (s.suites ?? []).some(has);
    return suites.map(keep).filter(has);
}

const smokeOnly: Suite = {
    title: 'smoke.spec.ts',
    file: 'smoke.spec.ts',
    specs: [test('smoke.spec.ts', 4, 'empty state shows', ['chromium'], ['smoke'])],
};
const mixed: Suite = {
    title: 'book.spec.ts',
    file: 'book.spec.ts',
    specs: [test('book.spec.ts', 3, 'opens', ['chromium'])],
    suites: [{
        title: 'Book',
        file: 'book.spec.ts',
        specs: [
            test('book.spec.ts', 56, 'structure @smoke', ['chromium']),
            test('book.spec.ts', 80, 'contents', ['chromium']),
            test('book.spec.ts', 90, 'toolbar', ['chromium'], ['smoke']),
        ],
    }],
};

describe('e2e-rest: second phase of a quick e2e run', () => {
    it('collects one entry per test and project, with the describe titles', () => {
        const ids = collectTests(report([mixed])).map((t) => t.id);
        expect(ids).toEqual([
            'chromium › book.spec.ts:3:1 › opens',
            'chromium › book.spec.ts:56:1 › Book › structure @smoke',
            'chromium › book.spec.ts:80:1 › Book › contents',
            'chromium › book.spec.ts:90:1 › Book › toolbar',
        ]);
        expect(collectTests(report([mixed]))[0].file).toBe(join(ROOT, 'book.spec.ts'));
    });

    it('skips a spec with only @smoke tests (e2e/smoke.spec.ts, research-clean-profile)', () => {
        const plan = planRest([join(ROOT, 'smoke.spec.ts')], report([smokeOnly]), report(withoutSmoke([smokeOnly])));
        expect(plan.action).toBe('skip');
        expect(plan.problems).toEqual([]);
        expect(plan.smoke).toEqual(['chromium › smoke.spec.ts:4:1 › empty state shows']);
    });

    it('runs the rest of a mixed spec, keeping its exact tests', () => {
        const plan = planRest([join(ROOT, 'book.spec.ts')], report([mixed]), report(withoutSmoke([mixed])));
        expect(plan.action).toBe('run');
        expect(plan.rest).toEqual(['chromium › book.spec.ts:3:1 › opens', 'chromium › book.spec.ts:80:1 › Book › contents']);
        expect(plan.smoke).toEqual([
            'chromium › book.spec.ts:56:1 › Book › structure @smoke',
            'chromium › book.spec.ts:90:1 › Book › toolbar',
        ]);
    });

    it('runs when a smoke-only spec comes with a mixed one', () => {
        const specs = [join(ROOT, 'smoke.spec.ts'), join(ROOT, 'book.spec.ts')];
        const plan = planRest(specs, report([smokeOnly, mixed]), report(withoutSmoke([smokeOnly, mixed])));
        expect(plan.action).toBe('run');
        expect(plan.rest).toHaveLength(2);
        expect(plan.smoke).toHaveLength(3);
    });

    it('counts every project: the rest of each one runs, only @smoke in all of them skips', () => {
        const two: Suite = {
            title: 'phone.spec.ts',
            file: 'phone.spec.ts',
            specs: [
                test('phone.spec.ts', 5, 'menu', ['chromium', 'mobile'], ['smoke']),
                test('phone.spec.ts', 9, 'sheet', ['chromium', 'mobile']),
            ],
        };
        const plan = planRest([join(ROOT, 'phone.spec.ts')], report([two]), report(withoutSmoke([two])));
        expect(plan.action).toBe('run');
        expect(plan.rest).toEqual(['chromium › phone.spec.ts:9:1 › sheet', 'mobile › phone.spec.ts:9:1 › sheet']);
        const smokeTwo: Suite = { ...two, specs: [two.specs[0]] };
        const skip = planRest([join(ROOT, 'phone.spec.ts')], report([smokeTwo]), report(withoutSmoke([smokeTwo])));
        expect(skip.action).toBe('skip');
        expect(skip.smoke).toHaveLength(2);
    });

    it('fails a spec that collects no test (ignored, emptied, wrong name), even beside a good one', () => {
        const specs = [join(ROOT, 'smoke.spec.ts'), join(ROOT, 'ghost.spec.ts')];
        const plan = planRest(specs, report([smokeOnly]), report(withoutSmoke([smokeOnly])));
        expect(plan.action).toBe('fail');
        expect(plan.problems.join('\n')).toContain('no test collected from /repo/e2e/ghost.spec.ts');
    });

    it('fails an empty collection', () => {
        const plan = planRest([join(ROOT, 'smoke.spec.ts')], report([]), report([]));
        expect(plan.action).toBe('fail');
    });

    it('fails a spec that does not load (an import error), in either listing', () => {
        const broken = [{ message: "Error: Cannot find module '/repo/e2e/gone.js'\n    at eval" }];
        const a = planRest([join(ROOT, 'smoke.spec.ts')], report([smokeOnly], broken), report([]));
        expect(a.action).toBe('fail');
        expect(a.problems).toEqual(["does not load: Error: Cannot find module '/repo/e2e/gone.js'"]);
        const b = planRest([join(ROOT, 'smoke.spec.ts')], report([smokeOnly]), report([], broken));
        expect(b.action).toBe('fail');
    });

    it('fails when the listing without @smoke holds a test the whole one does not', () => {
        const other: Suite = { title: 'x.spec.ts', file: 'x.spec.ts', specs: [test('x.spec.ts', 2, 'x', ['chromium'])] };
        const plan = planRest([join(ROOT, 'smoke.spec.ts')], report([smokeOnly]), report([other]));
        expect(plan.action).toBe('fail');
        expect(plan.problems.join('\n')).toContain('not in the whole collection');
    });

    it('fails when a spec path picks up tests of another file', () => {
        const extra: Suite = { title: 'smoke.spec.tsx', file: 'smoke.spec.tsx', specs: [test('smoke.spec.tsx', 2, 'y', ['chromium'])] };
        const plan = planRest([join(ROOT, 'smoke.spec.ts')], report([smokeOnly, extra]), report(withoutSmoke([smokeOnly, extra])));
        expect(plan.action).toBe('fail');
        expect(plan.problems.join('\n')).toContain('a test from a spec not asked for');
    });

    it('a spec whose tests are defined in an imported module counts as that spec (timeline-detail-scroll, verify-k062)', () => {
        const wrapper: Suite = { title: 'twin.spec.ts', file: 'twin.spec.ts', specs: [test('twin-tests.ts', 58, 'scrolls', ['chromium'])] };
        const plan = planRest([join(ROOT, 'twin.spec.ts')], report([wrapper]), report([wrapper]));
        expect(plan.problems).toEqual([]);
        expect(plan.action).toBe('run');
        expect(collectTests(report([wrapper]))[0].file).toBe(join(ROOT, 'twin.spec.ts'));
    });

    it('scripts/e2e.sh runs the second phase only through the plan, never a bare --grep-invert', () => {
        const sh = readFileSync(join(__dirname, '../../scripts/e2e.sh'), 'utf8');
        const code = sh.split('\n').filter((l) => !l.trim().startsWith('#'));
        const bare = code.filter((l) => l.includes('--grep-invert @smoke'));
        expect(bare).toEqual(['        0) run npx playwright test --grep-invert @smoke "$@" ;;']);
        expect(code.join('\n')).toContain('node scripts/e2e-rest.mjs "$@"');
        expect(code.join('\n')).toMatch(/--quick\)[\s\S]*rest \$specs/);
    });
});
