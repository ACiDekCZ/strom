/**
 * The time budgets of the performance tests (helpers/perf-budget.ts): a busy moment of the machine is not read as slow
 * code, slow code still fails. A clock of its own: each performance.now() pair takes what the script says.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureAgainstBudget } from './helpers/perf-budget.js';

afterEach(() => { vi.restoreAllMocks(); });

const BUDGET = { budgetMs: 300, calibrationRounds: 0, referenceMs: 44, minPairs: 3, maxPairs: 4, maxWallMs: 1e9 };

/** The clock steps through calibration, run, calibration, run, …: `cal` and `run` give each one's length. */
function clock(cal: (i: number) => number, run: (i: number) => number): void {
    let t = 0;
    // The calls in order: start; then per timed step its two ends (the loop's wall check asks once more after each pair).
    const steps: number[] = [0];
    const timed = (ms: number): void => { steps.push(0, ms); };
    timed(cal(0));
    for (let i = 0; i < 50; i++) { timed(run(i)); timed(cal(i + 1)); steps.push(0); }
    let at = 0;
    // The wall check is skipped only when the measuring ends there, so the script never runs ahead.
    vi.spyOn(performance, 'now').mockImplementation(() => (t += steps[at++] ?? 0));
}

describe('a time budget on a busy machine', () => {
    it('a quick calibration before a run the machine slowed down is not read as slow code', () => {
        // The first calibration in a quick moment (×2.5), the machine otherwise ×6: no pair to judge by.
        clock(i => (i === 0 ? 112 : 264), () => 847);
        const m = measureAgainstBudget(() => undefined, BUDGET);
        expect(m.judged).toBe(false);
        expect(m.pairs).toBe(4);
    });

    it('the slower calibration of the two sides scales the run', () => {
        clock(i => (i % 2 ? 176 : 88), () => 160);
        const m = measureAgainstBudget(() => undefined, BUDGET);
        expect(m).toMatchObject({ judged: true, ms: 40, factor: 4, pairs: 3 });
    });

    it('slow code on a machine at rest, or evenly slower, is over the budget', () => {
        clock(() => 44, () => 400);
        expect(measureAgainstBudget(() => undefined, BUDGET)).toMatchObject({ judged: true, ms: 400 });
        clock(() => 132, () => 1200);
        expect(measureAgainstBudget(() => undefined, BUDGET)).toMatchObject({ judged: true, ms: 400 });
    });
});
