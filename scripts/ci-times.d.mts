// Types of scripts/ci-times.mjs for its unit test (src/__tests__/ci-times.test.ts).
export interface Parts {
    e2e: number;
    unit: number;
}
export const PARTS: Parts;
export const PREP_KINDS: string[];

export interface StepClass {
    phase: 'prep' | 'tests' | 'cleanup' | 'other';
    kind: string | null;
}
export interface Outcomes {
    passed: number;
    failed: number;
    flaky: number;
    skipped: number;
    did_not_run: number;
    interrupted: number;
}
export interface E2eCounts {
    planned: number | null;
    workers: number | null;
    shard: number | null;
    outcomes: Outcomes | null;
    duration: string | null;
    summary: { shard: number; passed: number; flaky: number; failed: number; skipped: number | null; seconds: number } | null;
}
export interface UnitCounts {
    files: { parts: Record<string, number>; total: number } | null;
    tests: { parts: Record<string, number>; total: number } | null;
    duration_s: number | null;
}
export interface JobEntry {
    name: string;
    missing?: true;
    id?: number;
    attempt?: number;
    status?: string;
    conclusion?: string | null;
    started_at?: string | null;
    wait_s?: number | null;
    since_run_s?: number | null;
    total_s?: number | null;
    phases?: { prep: number; tests: number; cleanup: number; other: number };
    prep?: Record<string, number>;
    steps?: { name: string; phase: string; kind: string | null; s: number | null; conclusion: string | null }[];
    failed_step?: string | null;
    counts?: (E2eCounts & UnitCounts) | null;
}
export interface AttemptReport {
    run_id: number;
    attempt: number;
    head_sha: string;
    branch: string;
    event: string;
    run_started_at: string;
    logs_read: boolean;
    jobs: JobEntry[];
    e2e: {
        shards_expected: number;
        shards_with_counts: number;
        planned: number;
        outcomes: Outcomes;
        complete: boolean;
        start_spread_s: number | null;
    };
    problems: string[];
    conclusion?: string;
    workflow_s?: number | null;
    specs?: SpecTime[];
}
export interface SpecTime {
    file: string;
    tests: number;
    results: number;
    retries: number;
    ms: number;
    s: number;
    flaky: number;
    failed: number;
}

export function classifyStep(name: string): StepClass;
export function jobTimes(job: unknown, runStartedAt: string | null): Omit<JobEntry, 'name'>;
export function parseE2eLog(text: string): E2eCounts;
export function parseUnitLog(text: string): UnitCounts;
export function partsOf(jobs: unknown[]): Parts;
export function expectedJobs(run: unknown, parts?: Parts): string[];
export function attemptReport(input: {
    run: unknown;
    attempt: number;
    runStartedAt: string | null;
    jobs: unknown[];
    logs: Map<number, string | null> | null;
    expectE2e?: number | null;
}): AttemptReport;
export function specTimes(reports: unknown[]): SpecTime[];
export function formatTable(report: { attempts: AttemptReport[] }): string;
