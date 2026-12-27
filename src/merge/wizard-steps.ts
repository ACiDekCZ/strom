/**
 * Which steps of the import and merge guide (spec 134 §1) can be entered:
 * worked out from the choices and the plan only, no DOM.
 *
 * Two questions apart: whether a step can be entered at all (`stepInfo`), and
 * which steps are on this merge's way (`wizardPath`, spec 204 §1): "Step 2 of
 * 3". A step off the way still opens from the summary.
 */

import type { MergePlan, WizardChoices } from './plan.js';
import { planNeedsStep4 } from './plan-rules.js';

export type WizardStep = 1 | 2 | 3 | 4 | 5 | 6;
export const WIZARD_STEPS: readonly WizardStep[] = [1, 2, 3, 4, 5, 6];

/** ok: can be entered; skip: left out on this way (with a reason); locked: not yet (an earlier step is not done). */
export type StepState = 'ok' | 'skip' | 'locked';

/**
 * Why a step is skipped, for its second line in the step list:
 * newTree "new tree", scope "skipped · scope a)" (or b), allNew "all new",
 * compare (nothing is written, no step 6).
 */
export type StepSkipReason = 'newTree' | 'scope' | 'allNew' | 'compare';

export interface StepInfo {
    state: StepState;
    reason?: StepSkipReason;
}

/** What step 4 shows for a plan (Only compare shows what adding would decide). */
export function step4Need(plan: Pick<MergePlan, 'mode' | 'scope' | 'items'>): ReturnType<typeof planNeedsStep4> {
    return planNeedsStep4(plan.mode === 'compare' ? { ...plan, mode: 'add' } : plan);
}

/** Each step's state and, when skipped, why. A null plan: the comparison has not run yet. */
export function stepInfo(choices: Pick<WizardChoices, 'mode' | 'scope' | 'pickPeople' | 'writtenAt'>, plan: MergePlan | null): Record<WizardStep, StepInfo> {
    const newTree = choices.mode === 'new';
    // Pairs left to decide hold up step 3 on; unlinked groups left to decide (§6), only what comes after step 3.
    const pending = plan ? plan.items.some(i => i.kind === 'person-pending') : false;
    const groupsPending = plan ? plan.items.some(i => i.kind === 'group-pending') : false;
    const ready = !!plan && !pending;
    const done = ready && !groupsPending;

    const step2: StepInfo = newTree ? { state: 'skip', reason: 'newTree' } : { state: plan ? 'ok' : 'locked' };

    // A new tree goes past step 3 with everybody ("all new") unless people are picked (step 5's "Choose people…").
    const step3: StepInfo = newTree && !choices.pickPeople ? { state: 'skip', reason: 'allNew' } : { state: ready ? 'ok' : 'locked' };

    let step4: StepInfo;
    if (newTree) step4 = { state: 'skip', reason: 'newTree' };
    else if ((choices.scope === 'a' || choices.scope === 'b') && (!plan || step4Need(plan) === 'skip')) step4 = { state: 'skip', reason: 'scope' };
    else step4 = { state: done ? 'ok' : 'locked' };

    const step6: StepInfo = choices.mode === 'compare'
        ? { state: 'skip', reason: 'compare' }
        : { state: choices.writtenAt ? 'ok' : 'locked' };

    return {
        1: { state: 'ok' },
        2: step2,
        3: step3,
        4: step4,
        5: { state: done ? 'ok' : 'locked' },
        6: step6,
    };
}

/** Each step's state (§1 `stepAvailability`). */
export function stepAvailability(choices: Pick<WizardChoices, 'mode' | 'scope' | 'pickPeople' | 'writtenAt'>, plan: MergePlan | null): Record<WizardStep, StepState> {
    const info = stepInfo(choices, plan);
    const out = {} as Record<WizardStep, StepState>;
    for (const s of WIZARD_STEPS) out[s] = info[s].state;
    return out;
}

/** The pairs the comparison found, joined in advance or by a decision, or still to decide. */
export function hasPairs(plan: MergePlan): boolean {
    return plan.items.some(i => i.kind === 'person-join' || i.kind === 'person-pending');
}

/** Whether step 4 holds something to decide on the way: a conflict of relations, or details decided one by one. */
function rulesToDecide(choices: Pick<WizardChoices, 'mode' | 'scope'>, plan: MergePlan): boolean {
    if (choices.mode !== 'add' || step4Need(plan) === 'skip') return false;
    if (plan.items.some(i => i.kind === 'relation' && i.rel !== 'unknown-parents')) return true;
    if (choices.scope === 'c') return plan.conflicts.differences > 0;
    // A reply to a share: only what contradicts waits to be decided, the rest has its rule.
    return choices.scope === 's' && plan.items.some(i => i.kind === 'field' && !!i.walk);
}

/**
 * The steps of this merge's way (spec 204 §1), in order: only those with
 * something to do. Steps 3 and 4 with nothing to decide are left out (they
 * open from the summary); step 6 comes after the write and is not counted.
 * `opened`: the steps already on the way, which stay on it, so that "Step 2
 * of 3" never turns into "of 2" by a decision; a decision can add a step.
 *
 * An unlinked group is asked about once no pair waits: until then a group
 * may still get its link from a pair, and its step could not go away again.
 */
export function wizardPath(choices: Pick<WizardChoices, 'mode' | 'scope' | 'pickPeople'>, plan: MergePlan | null, opened: readonly WizardStep[] = []): WizardStep[] {
    const on = new Set<WizardStep>([1, 5, ...opened.filter(s => s < 5)]);
    if (choices.mode === 'new') {
        on.delete(2);
        on.delete(4);
    } else if (!plan || hasPairs(plan)) on.add(2);
    if (choices.pickPeople) on.add(3);
    if (plan) {
        const pairs = plan.items.some(i => i.kind === 'person-pending');
        if (!pairs && plan.items.some(i => i.kind === 'group-pending')) on.add(3);
        if (rulesToDecide(choices, plan)) on.add(4);
    }
    return WIZARD_STEPS.filter(s => on.has(s));
}

/** The step after `from` on the way; null after the last. */
export function nextStep(from: WizardStep, path: readonly WizardStep[]): WizardStep | null {
    return path.find(s => s > from) ?? null;
}

/** The step before `from` on the way; null before the first. */
export function previousStep(from: WizardStep, path: readonly WizardStep[]): WizardStep | null {
    return [...path].reverse().find(s => s < from) ?? null;
}
