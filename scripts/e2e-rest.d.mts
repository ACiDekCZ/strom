// Types of scripts/e2e-rest.mjs for its unit test (src/__tests__/e2e-rest-plan.test.ts).
export interface ListedTest {
    id: string;
    file: string;
    project: string;
    title: string;
}
export interface RestPlan {
    action: 'run' | 'skip' | 'fail';
    problems: string[];
    rest: string[];
    smoke: string[];
}
export function collectTests(report: unknown): ListedTest[];
export function planRest(specs: string[], full: unknown, rest: unknown): RestPlan;
