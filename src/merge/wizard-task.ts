/**
 * What the import and merge guide asks now (spec 204 §2, §3), worked out from
 * the choices, the plan and a few facts: the task line of a step (one
 * sentence of what the step asks and one of its state, with how much is left)
 * and what the primary button does. No DOM.
 */

import type { MergeWizardState } from './types.js';
import type { MergePlan } from './plan.js';
import { decidedDifferences } from './summary.js';
import { nextStep, type WizardStep } from './wizard-steps.js';
import { strings } from '../strings.js';
import { isTreeSource, sourceBy, sourceFrom } from './wizard-text.js';

/** wait: something here is to be decided; none: nothing is; done: the step's work is over. For the reader and the focus, not for a color. */
export type TaskKind = 'wait' | 'none' | 'done';

export interface TaskLine {
    task: string;
    state: string;
    kind: TaskKind;
}

/** The pairs of step 2: how many the comparison found, how many joined themselves, whether one was decided. */
export interface PairTally {
    of: number;
    auto: number;
    decided: number;
}

export interface TaskContext {
    /** The comparison of step 1 runs. */
    comparing: boolean;
    /** The write of step 5 runs. */
    writing: boolean;
    /** The steps of the way (`wizardPath`). */
    path: readonly WizardStep[];
    pairs?: PairTally;
    /** New persons ticked to be added, and all the new ones. */
    whom?: { n: number; of: number };
    /** A reply to a share with its baseline: the share's date and what it brings. */
    share?: { date: string; counts: string } | null;
    /** The new tree's name (step 1's New tree, or a merge written into a new one). */
    newTree?: string;
    /** The import is a copy of the tree: nothing to write (13b). */
    copy?: boolean;
    /** Step 2 shows everyone in one list, not a pair. */
    overview?: boolean;
    /** The summary shows its detailed list, not the sentences. */
    detail?: boolean;
}

function pendingOf(plan: MergePlan | null): { pairs: number; groups: number } {
    return {
        pairs: plan ? plan.items.filter(i => i.kind === 'person-pending').length : 0,
        groups: plan ? (plan.groups ?? []).filter(g => g.decision === null).length : 0,
    };
}

function firstStep(ws: MergeWizardState, ctx: TaskContext): TaskLine {
    const W = strings.mergeWizard;
    const c = ws.choices;
    const line = (task: string, state: string): TaskLine => ({ task, state, kind: 'none' });
    if (c.source.persons === 0) return line(W.taskEmpty(isTreeSource(c.source)), W.stateEmpty);
    if (c.json) return line(W.modeJson, W.modeJsonDesc);
    if (c.mode === 'new') return line(W.taskNewTree(ctx.newTree ?? c.targetName, c.source.persons), W.stateNewTree);
    // No tree can take the import: another one, or a new tree.
    if (!c.targetTreeId) return line(W.whatToDo, W.nothingYet);
    const tree = isTreeSource(c.source);
    const again = ws.compared ? W.changeRecompare : null;
    if (c.mode === 'compare') return line(W.taskCompare(sourceFrom(c.source), c.targetName), again ?? W.stateCompare);
    if (ctx.share) return line(W.taskShare(ctx.share.date, c.targetName), ctx.share.counts);
    const state = again ?? (tree ? W.stateRoute(c.source.label) : W.stateRouteFile);
    if (c.scope === 'd') return line(W.taskFill(sourceFrom(c.source), c.targetName), state);
    return line(tree ? W.taskRoute(c.source.label, c.targetName) : W.taskRouteFile(c.source.label, c.targetName), state);
}

function pairsStep(ws: MergeWizardState, plan: MergePlan | null, ctx: TaskContext): TaskLine {
    const W = strings.mergeWizard;
    const pairs = ctx.pairs ?? { of: 0, auto: 0, decided: 0 };
    const waiting = pendingOf(plan).pairs;
    if (ctx.overview) {
        return { task: W.taskOverview(ws.choices.source.persons, sourceFrom(ws.choices.source)), state: W.stateOverview, kind: waiting > 0 ? 'wait' : 'done' };
    }
    if (waiting > 0) {
        const auto = pairs.auto ? ` ${W.statePairsAuto(pairs.auto)}` : '';
        return { task: W.taskPairsQ, state: W.statePairsLeft(waiting, pairs.of) + auto, kind: 'wait' };
    }
    if (pairs.of === 0) return { task: W.taskPairsQ, state: W.stateNoPairs(sourceFrom(ws.choices.source), ws.choices.targetName, ws.choices.source.persons), kind: 'done' };
    if (pairs.decided === 0 && pairs.auto > 0) return { task: W.taskPairsQ, state: W.statePairsAutoOnly(pairs.auto), kind: 'done' };
    const next = nextStep(2, ctx.path);
    return { task: W.taskPairsQ, state: next && next < 5 ? W.statePairsDoneStep(W.steps[next - 1]) : W.statePairsDone, kind: 'done' };
}

/**
 * Whose choices hold on What applies (§7): the tree's by default, else each
 * side with its number of differences (the ones the summary counts); so a
 * choice for all is told at once.
 */
function rulesState(c: MergeWizardState['choices'], plan: MergePlan | null): string {
    const W = strings.mergeWizard;
    const n = { mine: 0, import: 0, both: 0 };
    for (const d of plan ? decidedDifferences(plan) : []) n[d.side]++;
    if (!n.import && !n.both) return (c.rules?.all ?? 'mine') === 'mine' ? W.stateRulesDefault(c.targetName) : W.stateRulesOther;
    return W.stateRulesNow([
        ...(n.mine ? [W.differencesOf(W.relByTree(c.targetName), n.mine)] : []),
        ...(n.import ? [W.differencesOf(sourceBy(c.source), n.import)] : []),
        ...(n.both ? [W.differencesOf(W.both.toLocaleLowerCase(), n.both)] : []),
    ].join(', '));
}

/** Someone added has a checkbox of their own on Whom to add; a family with no link to the tree is decided as a whole. */
function canUntick(plan: MergePlan | null): boolean {
    const whole = new Set((plan?.groups ?? []).filter(g => g.kind !== 'singles').flatMap(g => g.persons));
    return !!plan?.items.some(i => i.kind === 'person-add' && i.on && !whole.has(i.id));
}

/** The task line of the step the guide stands on: what it asks, and where it is with it (§2). */
export function taskLine(ws: MergeWizardState, plan: MergePlan | null, ctx: TaskContext): TaskLine {
    const W = strings.mergeWizard;
    const c = ws.choices;
    // The progress under it says how far the comparison is.
    if (ctx.comparing) return { task: W.comparing, state: W.nothingYet, kind: 'none' };
    const newTree = c.mode === 'new' || c.into === 'new';
    const target = newTree ? ctx.newTree ?? c.targetName : c.targetName;
    if (ws.step === 6 || c.writtenAt) {
        return { task: newTree ? W.doneTitleNew(target) : W.doneTitle(target), state: newTree ? W.doneStateNew : W.doneState, kind: 'done' };
    }
    if (ctx.writing) return { task: W.writingTask(target), state: W.writingSafe, kind: 'none' };
    // Everyone is in the tree already (13b): said on every step, the button only closes.
    if (ctx.copy && ws.step >= 2) return { task: W.taskCopy(c.source.persons, c.targetName), state: [W.stateCopy, plan?.couplesHaveMore ? W.stateCopyCouples(W.scopeB) : '',
        plan && (plan.scope === 'a' || plan.scope === 'b') && plan.conflicts.differences ? W.stateCopyDiffer(plan.conflicts.differences, W.scopeC) : ''].filter(Boolean).join(' '), kind: 'done' };
    const left = pendingOf(plan);
    // A pair waits while another step is open (a merge saved before the way): said where it is, whatever the step.
    const pairsWait = ws.step > 2 && left.pairs > 0 ? W.statePairsLeft(left.pairs, ctx.pairs?.of ?? left.pairs) : null;
    const groupsWait = left.groups > 0 ? W.stateGroupsLeft(left.groups) : null;
    const wait = pairsWait ?? groupsWait;
    switch (ws.step) {
        case 1: return firstStep(ws, ctx);
        case 2: return pairsStep(ws, plan, ctx);
        case 3: {
            const { n, of } = ctx.whom ?? { n: 0, of: 0 };
            const task = groupsWait ? W.taskWhomQ : n === of ? W.taskWhom(n) : W.taskWhomSome(n, of);
            return { task, state: wait ?? (canUntick(plan) ? W.stateWhom : W.stateWhomNone), kind: wait ? 'wait' : 'none' };
        }
        case 4: {
            return { task: W.taskRules, state: wait ?? rulesState(c, plan), kind: wait ? 'wait' : 'none' };
        }
        default: {
            const compare = c.mode === 'compare';
            const task = compare ? W.taskSummaryCompare : W.taskSummary;
            if (wait) return { task, state: wait, kind: 'wait' };
            // Nobody of the import is in the tree: step 2 was not on the way, so it is said here.
            const all = !!ctx.whom && ctx.whom.n === c.source.persons;
            if (!newTree && all && ctx.pairs?.of === 0) return { task, state: W.stateNoPairs(sourceFrom(c.source), c.targetName, c.source.persons), kind: 'none' };
            return { task, state: compare ? W.stateCompare : ctx.detail ? W.stateDetail : W.stateSummary, kind: 'none' };
        }
    }
}

// ==================== THE PRIMARY BUTTON (§3) ====================

/** What a press of the primary button does. */
export type PrimaryAction =
    | 'close' | 'done' | 'json' | 'compare' | 'write' | 'savePlan'
    /** Step 1 cannot go into the chosen tree: the list of trees, End following, or Unlock. */
    | 'pickTarget' | 'endFollow' | 'unlock'
    /** The first pair, or the first unlinked group, still to decide. */
    | 'pair' | 'group'
    /** The step `to` of the way; the summary from a step opened beside it. */
    | 'step' | 'summary'
    /** Work runs: the button says so and waits. */
    | 'busy';

export interface Primary {
    label: string;
    action: PrimaryAction;
    enabled: boolean;
    to?: WizardStep;
    /** Why the way goes elsewhere first; only for an encrypted tree. */
    why?: string;
}

export interface PrimaryContext {
    comparing: boolean;
    writing: boolean;
    written: boolean;
    path: readonly WizardStep[];
    /** A question waiting for its answer is on the screen: its answers are the main action, no primary button. */
    asking: boolean;
    copy: boolean;
    /** The target is encrypted and locked (13f). */
    encrypted: boolean;
    /** No tree can take the import, one of them only because it is followed live. */
    live: boolean;
    /** The last write did not land. */
    failed: boolean;
    /** People the write adds and joins; the new tree's people. */
    counts?: { added: number; joined: number; newTree: number };
}

/** The primary button of the step, or null when a question on the screen waits: it always leads somewhere (§3). */
export function primaryAction(ws: MergeWizardState, plan: MergePlan | null, ctx: PrimaryContext): Primary | null {
    const W = strings.mergeWizard;
    const c = ws.choices;
    const on = (action: PrimaryAction, label: string, more: Partial<Primary> = {}): Primary => ({ action, label, enabled: true, ...more });
    if (ctx.written) return on('done', W.done);
    if (ctx.comparing) return on('busy', W.btnComparing, { enabled: false });
    if (ctx.writing) return on('busy', W.btnWriting, { enabled: false });
    if (ws.step === 1) {
        const n = c.source.persons;
        if (n === 0) return on('close', strings.buttons.close);
        if (c.json) return on('json', W.btnJson);
        if (c.mode !== 'new') {
            if (!c.targetTreeId) return ctx.live ? on('endFollow', W.blockLiveAction) : on('pickTarget', W.pickOther);
            if (ctx.encrypted) return on('unlock', W.unlockTree(c.targetName), { why: W.encLocked(c.targetName) });
            if (!ws.compared) return on('compare', W.btnCompare(n, c.targetName));
        }
    }
    // A copy of the tree (13b): nothing to write.
    if (ctx.copy && ws.step >= 2) return on('close', strings.buttons.close);
    if (ctx.asking) return null;
    const left = pendingOf(plan);
    if (ws.step >= 2 && left.pairs > 0) return on('pair', W.btnNextPending(left.pairs));
    if (ws.step >= 3 && left.groups > 0) return on('group', W.btnNextPending(left.groups));
    if (ws.step === 5) {
        if (c.mode === 'compare') return on('savePlan', W.savePlan);
        if (ctx.failed) return on('write', W.tryAgain);
        const n = ctx.counts ?? { added: 0, joined: 0, newTree: 0 };
        return on('write', c.mode === 'new' || c.into === 'new' ? W.btnNewTree(n.newTree) : W.btnWriteSum(n.added, n.joined));
    }
    if (!ctx.path.includes(ws.step)) return on('summary', W.btnBackToSummary, { to: 5 });
    const to = nextStep(ws.step, ctx.path) ?? 5;
    if (to < 5) return on('step', W.btnNext(W.steps[to - 1]), { to });
    return on('step', ws.step === 1 && c.mode === 'new' ? W.btnToSummaryN(c.source.persons) : W.btnToSummary, { to });
}
