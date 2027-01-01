/**
 * The import and merge guide's frame (spec 134 §1): one window `#merge-modal`
 * with one way through its steps (spec 204): the progress ("Step 2 of 3"),
 * the task line (what the step asks and how much is left), the step's body,
 * the answers to the question that waits and the footer with one primary
 * button, which always leads on.
 *
 * The guide keeps no state in the DOM: where it stands and what was chosen
 * live in the merge state (`MergeState.wizard`: step, reached step,
 * comparison done, `WizardChoices`), saved with the merge. Every number comes
 * from `planCounts` of the plan built from that state.
 *
 * The merge's life (start, resume, Esc, saving for later, the write) is the
 * MergerUI facade's (`ui.ts`); it hands the guide a host. What a step asks and
 * where the primary button goes is worked out in `wizard-task.ts`.
 */

import type { MergeState, MergeWizardState } from './types.js';
import type { SavedMergeRule, StromData, TreeId } from '../types.js';
import { SettingsManager } from '../settings.js';
import { applySavedRule, ruleFromChoices } from './saved-rules.js';
import { planCounts, wizardPlan, type MergePlan, type PlanCounts, type PlanMode, type PlanSource, type WizardChoices } from './plan.js';
import { nextStep, previousStep, stepInfo, wizardPath, type StepInfo, type WizardStep } from './wizard-steps.js';
import { primaryAction, taskLine, type Primary, type TaskLine } from './wizard-task.js';
import { newPersons } from './plan-select.js';
import { newTreeName } from './write.js';
import { strings, countText } from '../strings.js';
import { shareKindsText } from '../share-diff.js';
import { announceText } from '../ui/live-announce.js';
import { escapeHtml, glyph, stepName, type AnswerAside, type AnswerOption, type Step1Env, type Step2Env, type Step6Env, type StepContext, type TargetBlock, type WriteAction, type WriteStatus } from './steps/context.js';
import { TreeManager } from '../tree-manager.js';
import { DataManager } from '../data.js';
import { getUI } from '../ui-ref.js';
import { renderStep1, parkGedcomSummary } from './steps/step1-what.js';
import { isCopyOfTarget, overviewShown, pairTally, renderStep2, showFirstPending, step2Opened } from './steps/step2-who.js';
import { barHtml, setBarShare } from '../ui/prog-bar.js';
import { busySpinHtml } from '../ui/busy.js';
import { focusFirstGroup, renderStep3 } from './steps/step3-whom.js';
import { renderStep4 } from './steps/step4-rules.js';
import { detailShown, renderStep5, showWriteStatus } from './steps/step5-plan.js';
import { renderStep6, writtenWhen } from './steps/step6-done.js';
import { rethrowNotWhole } from '../whole-tree.js';

export type { WizardStep } from './wizard-steps.js';

/** What the facade does for the guide. */
export interface WizardHost {
    /** The merge state (null once the merge closed). */
    state(): MergeState | null;
    /** A choice or a decision changed: unsaved, saved automatically. */
    changed(): void;
    /** The step changed: the place is saved with the merge (nothing decided). */
    moved(): void;
    saveForLater(): void;
    /** Leave the comparison (Only compare): nothing is written. */
    finishCompare(): void;
    /**
     * Write the plan (step 5); resolves when the write ended either way, its
     * state said through `setWriteStatus`. `retention` answers 8e.
     */
    write(plan: MergePlan, opts?: { retention?: 'keep-both' | 'drop-oldest' }): Promise<void>;
    /** 8d: Backups… of the target, the guide waiting under it. */
    openBackups?(): void;
    /** 8d: Save the tree to a file… (the target as JSON). */
    saveTargetFile?(): void;
    /** What step 2 does beyond the choices. */
    step2?(): Step2Env;
    /**
     * Step 1's Compare: the people of the import matched with the chosen
     * target (the merge state replaced), in parts with its progress. False
     * when it did not run or was stopped (the state as it was).
     */
    compare(run?: CompareRun): Promise<boolean>;
    /** Step 1's Download JSON (a GEDCOM file): the converted data saved, the guide closed, nothing written. */
    downloadJson(): void;
    /** What step 1 reads and does beyond the choices. */
    step1?(): Step1Env;
    /** Step 5's Save the list… (K6.4): the plan as .txt and .json. */
    savePlan?(plan: MergePlan): void;
    /** Step 6 (§9): the written merge and its actions; null before a write. */
    step6?(): Step6Env | null;
    /** Step 6's Done (Esc, ×): the guide closes after the write. */
    finishDone?(): void;
}

/** A running comparison (K3.5): its progress in work units, and the signal that stops it. */
export interface CompareRun {
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
}

/** Where the guide's import comes from and where it goes, for fresh choices. */
export interface WizardSource {
    source: PlanSource;
    mode?: PlanMode;
    targetTreeId: TreeId | null;
    targetName: string;
    research?: boolean;
    /** The rule saved for the file's program (K10.4): step 1 starts filled in from it. */
    saved?: SavedMergeRule | null;
    /** A reply to a share: the tree as it was shared (MergeState.base); scope s) is its default (spec 179 §5). */
    base?: StromData;
}

function newPlanId(): string {
    return `plan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The choices a guide starts with: Add to a tree (or the given mode), scope
 * a), my tree applies; or the scope and rules saved for the file's program
 * (K10.4). A reply to a share with its baseline: scope s) under "More
 * precise, unless it contradicts" (spec 179 §5).
 */
export function freshChoices(src: WizardSource, state: MergeState): WizardChoices {
    const share = src.source.kind === 'share' && !!src.base;
    return applySavedRule({
        mode: src.mode ?? 'add',
        targetTreeId: src.targetTreeId,
        scope: share ? 's' : 'a',
        ...(share ? { rules: { all: 'precise' as const } } : {}),
        swapped: false,
        source: src.source,
        targetName: src.targetName,
        ...(src.research ? { targetResearch: true } : {}),
        ...(state.target ? { targetFingerprint: state.target.fingerprint } : {}),
        planId: newPlanId(),
        createdAt: new Date().toISOString(),
    }, src.saved);
}

/** Where the import goes, "{source} → {target}" (the source alone for a new tree): the header's line, the toast of Save for later. */
export function wizardRoute(choices: Pick<WizardChoices, 'mode' | 'source' | 'targetName'> & { targetTreeId?: WizardChoices['targetTreeId'] }): string {
    // New tree, or no tree that can take the import (every tree blocked): the file alone.
    if (choices.mode === 'new' || 'targetTreeId' in choices && !choices.targetTreeId) return choices.source.label;
    return `${choices.source.label} → ${choices.targetName}`;
}

/** The window's title by where the import comes from (§1). */
export function wizardTitle(choices: Pick<WizardChoices, 'mode' | 'source'>): string {
    const W = strings.mergeWizard;
    if (choices.mode === 'compare') return W.titleCompare;
    if (choices.source.kind === 'share') return W.titleShare;
    if (choices.source.kind === 'tree' || choices.source.kind === 'view') return W.titleTrees;
    return W.titleImport;
}

/** The counts said in words ("Joined 40, New 129, Not added 0, To decide 18"). */
export function countsWords(c: PlanCounts): string {
    const W = strings.mergeWizard;
    return [`${W.cntJoined} ${countText(c.joined)}`, `${W.cntNew} ${countText(c.added)}`,
        `${W.cntSkipped} ${countText(c.skipped)}`, `${W.cntPending} ${countText(c.pending)}`].join(', ');
}

/**
 * Why the tree cannot be the import's target (§2), null when it can: locked
 * in Manage trees, from a newer app version, followed live from the research,
 * or open read-only. A blocked tree stays in step 1's list, said why.
 */
export function targetBlock(treeId: TreeId): TargetBlock | null {
    const meta = TreeManager.getTreeMetadata(treeId);
    if (!meta) return 'readOnly';
    if (meta.isLocked) return 'locked';
    if (TreeManager.isTreeNewer(treeId)) return 'newer';
    const open = !DataManager.isViewMode() && DataManager.getCurrentTreeId() === treeId;
    if (open) {
        let live = false;
        // Only following that applies to this tree blocks it: ◎ is a device
        // preference and stays on when a copy or an unlinked tree is opened.
        try { live = getUI().isLiveFollowActive(); } catch (err) { rethrowNotWhole(err); /* no UI (unit tests) */ }
        if (live) return 'live';
        if (DataManager.isReadOnly()) return 'readOnly';
    }
    return null;
}

/** The block said in words, for the tree's line and its tooltip. */
export function targetBlockText(block: TargetBlock, treeId: TreeId): string {
    const W = strings.mergeWizard;
    const meta = TreeManager.getTreeMetadata(treeId);
    const name = meta?.name ?? '';
    switch (block) {
        case 'locked': return W.blockLocked(name);
        case 'newer': return W.blockNewer(name, meta?.dataVersion ?? 0);
        case 'live': return W.blockLive;
        case 'readOnly': return W.blockReadOnly;
    }
}

const CHEVRON = '<svg class="merge-progress-chev" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

/** No tree can take the import: the focus on the first tree or way of step 1 that can be chosen. */
function focusTargets(): void {
    const body = document.getElementById('merge-step-body');
    const at = body?.querySelector<HTMLElement>('.merge-s1-target:not(.is-blocked) input')
        ?? body?.querySelector<HTMLElement>('[data-mode="new"]');
    at?.scrollIntoView?.({ block: 'nearest' });
    at?.focus();
}

export class MergeWizard {
    private plan: MergePlan | null = null;
    private busy = false;
    /** Where the write of step 5 stands (§8 8a–8f), null when no state is said. */
    private writeStatus: WriteStatus | null = null;
    /** The comparison running from step 1 (K3.5): shown as step 2's progress, stopped by Stop or Back. */
    private comparing: { ctrl: AbortController; started: number; share: number; treePersons: number } | null = null;

    /** The question of the step that waits for its answer (a pair to decide): asked above the footer, in place of the primary button. */
    private answer: { question: string; options: readonly AnswerOption[]; aside?: AnswerAside } | null = null;

    constructor(private readonly host: WizardHost) {}

    private get ws(): MergeWizardState | undefined {
        return this.host.state()?.wizard;
    }

    /** The step the guide stands on. */
    get step(): WizardStep {
        return this.ws?.step ?? 1;
    }

    /** The plan of the current choices (null before the comparison). */
    get currentPlan(): MergePlan | null {
        return this.plan;
    }

    /**
     * Open the guide over the facade's merge state: fresh choices from
     * `src`, or the saved place (`state.wizard`) of a resumed merge. A merge
     * saved before the guide existed opens at step 2 (its comparison ran).
     */
    open(src: WizardSource, opts: { compared?: boolean } = {}): void {
        const state = this.host.state();
        if (!state) return;
        if (!state.wizard) {
            const compared = !!opts.compared;
            state.wizard = { step: compared ? 2 : 1, reached: compared ? 2 : 1, compared, choices: freshChoices(src, state) };
        }
        this.busy = false;
        const ws = state.wizard;
        this.askGroups(ws);
        this.rebuild();
        // A merge saved on step 2 opens there even when nothing in it waits any more.
        if (ws.step === 2 && ws.choices.mode !== 'new' && !ws.path?.includes(2)) {
            ws.path = [2];
            this.rebuild();
        }
        if (state.wizard.step === 2) step2Opened(state, this.plan);
        this.render(true);
    }

    /** The guide's window closed: no more redraws. */
    close(): void {
        this.plan = null;
        this.busy = false;
        this.writeStatus = null;
        this.answer = null;
        this.stopCompare();
    }

    /** Stop the running comparison: back on step 1 with its choices (nothing lost, K3.5). */
    stopCompare(): void {
        this.comparing?.ctrl.abort();
    }

    /** The comparison of step 1 runs (its progress stands in step 2's place). */
    get isComparing(): boolean {
        return !!this.comparing;
    }

    /** The plan again from the choices and the decisions, and the way with it. */
    rebuild(): void {
        const state = this.host.state();
        this.plan = state ? wizardPlan(state) : null;
        const ws = state?.wizard;
        if (!ws || ws.choices.writtenAt) return;
        // A step already on the way stays on it; before the comparison the way is only a guess.
        const opened = ws.compared || ws.step > 1 ? ws.path ?? [] : [];
        const path = wizardPath(ws.choices, this.plan, opened);
        if (path.join() !== ws.path?.join()) ws.path = path;
    }

    /** The steps of this merge's way. */
    private get path(): readonly WizardStep[] {
        return this.ws?.path ?? [1, 2, 5];
    }

    /** Step 2, 3 or 4 opened beside the way (from the summary): it leads back there. */
    private isSide(step: WizardStep): boolean {
        return step >= 2 && step <= 4 && !this.comparing && !this.path.includes(step);
    }

    /** From the comparison on the unlinked groups are asked about (§6): one left undecided holds the write up. */
    private askGroups(ws: MergeWizardState): void {
        if (ws.compared && ws.choices.mode !== 'new' && !ws.choices.groups) ws.choices = { ...ws.choices, groups: {} };
    }

    /** Each step's state on this way. */
    info(): Record<WizardStep, StepInfo> {
        const ws = this.ws;
        if (!ws) return stepInfo({ mode: 'add', scope: 'a' }, null);
        return stepInfo(ws.choices, this.plan);
    }

    /**
     * A decision or a choice changed: the plan, the way, the task line and
     * the footer again. The step's body is drawn again only with `body`
     * (step 2's list updates itself in place and keeps its scroll).
     */
    refresh(opts: { body?: boolean } = {}): void {
        this.rebuild();
        if (typeof document === 'undefined' || !this.ws) return;
        this.renderHeader();
        this.renderSteps();
        this.renderTask();
        if (opts.body) this.renderBody();
        this.renderFooter();
    }

    /** Merge a change of the choices in (the steps' `update`), the step drawn again. */
    update(change?: Partial<WizardChoices>): void {
        const ws = this.ws;
        if (!ws) return;
        if (change) ws.choices = { ...ws.choices, ...change };
        // Another mode or scope: another way (the pairs already compared stay on it).
        if (ws.step === 1 && ws.path && change && ('mode' in change || 'scope' in change)) ws.path = ws.path.filter(s => s === 2);
        // A choice changed: a state of an earlier write no longer says the truth.
        if (!this.busy) this.writeStatus = null;
        this.host.changed();
        this.refresh({ body: true });
    }

    /** Go to a step that can be entered (skipped and locked ones cannot). */
    go(step: WizardStep): void {
        const ws = this.ws;
        // Written: the steps before cannot be opened any more (§9).
        if (!ws || this.busy || this.written) return;
        const at = this.info()[step];
        // A step 4 skipped by the scope still opens to say why (7e).
        if (at.state !== 'ok' && !(at.reason === 'scope' && this.plan)) return;
        ws.step = step;
        if (step > ws.reached) ws.reached = step;
        this.writeStatus = null;
        // Step 2 opens on a pair still waiting in Maybe the same (K10.5).
        const state = this.host.state();
        if (step === 2 && state) step2Opened(state, this.plan);
        this.host.moved();
        this.render(true);
    }

    /**
     * To the first pair still to decide (K10.5), its question asked; with no
     * pair left, to the first unlinked group to decide (§6, step 3).
     */
    showPending(): void {
        const plan = this.plan;
        if (!this.ws || !plan || this.busy || this.written) return;
        if (!plan.items.some(i => i.kind === 'person-pending')) {
            if (!plan.items.some(i => i.kind === 'group-pending')) return;
            if (this.step !== 3) this.go(3);
            if (this.step === 3) focusFirstGroup();
            return;
        }
        if (this.step !== 2) this.go(2);
        const state = this.host.state();
        if (this.step !== 2 || !state || !showFirstPending(state, plan)) return;
        this.renderBody();
        this.renderFooter();
    }

    /** The primary button (§3): what it does is worked out with its words. */
    async next(): Promise<void> {
        const p = this.primary();
        if (!p?.enabled || this.busy) return;
        const env = this.host.step1?.();
        switch (p.action) {
            case 'done': this.host.finishDone?.(); break;
            // An import with nobody in it (13a), a copy of the tree (13b): only Close.
            case 'close': this.host.finishCompare(); break;
            case 'json': this.host.downloadJson(); break;
            case 'pickTarget': focusTargets(); break;
            case 'endFollow': {
                const live = env?.targets().find(t => t.block === 'live');
                if (live) env!.endFollowAsk(live.treeId);
                break;
            }
            case 'unlock': env?.unlock(); break;
            case 'compare': await this.compareNow(); break;
            case 'pair': case 'group': this.showPending(); break;
            case 'step': case 'summary': this.go(p.to!); break;
            case 'savePlan':
                // Only compare: the button saves the list, then the guide closes (nothing written).
                if (this.plan) this.host.savePlan?.(this.plan);
                this.rememberRule();
                this.host.finishCompare();
                break;
            case 'write': await this.writeNow(); break;
            case 'busy': break;
        }
    }

    /** Opened with everything step 1 asks already chosen: compared right away; anything in the way (a locked tree) leaves step 1. */
    compareAtOnce(): void {
        if (this.step === 1 && this.primary()?.action === 'compare') void this.next();
    }

    /** Step 1's Compare (K3.5), then the first step of the way after it. */
    private async compareNow(): Promise<void> {
        const state = this.host.state()!;
        const ctrl = new AbortController();
        this.busy = true;
        this.comparing = {
            ctrl, started: Date.now(), share: 0,
            treePersons: Object.values(state.existingData.persons).filter(p => !p.isPlaceholder).length,
        };
        this.render(true);
        let ok = false;
        try {
            ok = await this.host.compare({ signal: ctrl.signal, onProgress: (done, total) => this.compareProgress(done, total) });
        } finally {
            this.busy = false;
            this.comparing = null;
        }
        // The merge state was replaced by the comparison's.
        const now = this.ws;
        if (!now) return;
        if (!ok) {
            // Stopped (or the target could not be read): step 1 again, its choices kept.
            this.render(true);
            return;
        }
        now.compared = true;
        delete now.path;
        this.askGroups(now);
        this.rebuild();
        this.host.changed();
        const to = nextStep(1, this.path);
        if (to) this.go(to);
    }

    /** The plan is written: the guide stands on step 6 (§9), nothing before it opens again. */
    get written(): boolean {
        const ws = this.ws;
        return !!ws && !!ws.choices.writtenAt && ws.step === 6;
    }

    /**
     * The write landed: step 6 (§9), the steps before locked. Nothing is
     * saved for later any more. `plan`: the plan as written, for the step
     * opened again (What happened).
     */
    showDone(plan?: MergePlan): void {
        const ws = this.ws;
        if (!ws) return;
        if (plan) this.plan = plan;
        this.busy = false;
        ws.step = 6;
        ws.reached = 6;
        this.writeStatus = null;
        this.render(true);
    }

    /** Step 5's write (§8): the button off while it runs, its state above the list. */
    private async writeNow(retention?: 'keep-both' | 'drop-oldest'): Promise<void> {
        const plan = this.plan;
        if (!plan || this.busy || this.info()[5].state !== 'ok') return;
        this.busy = true;
        this.writeStatus = null;
        this.renderTask();
        this.renderFooter();
        try {
            await this.host.write(plan, retention ? { retention } : {});
            if (this.ws?.choices.writtenAt) this.rememberRule();
        } finally {
            this.busy = false;
            if (this.host.state()) {
                this.renderTask();
                this.renderFooter();
            }
        }
    }

    /** Step 5's "Remember for files from {program}" ticked: the scope and the rules saved for the program (K10.4). */
    private rememberRule(): void {
        const c = this.ws?.choices;
        const rule = c?.remember ? ruleFromChoices(c) : null;
        if (rule) SettingsManager.setMergeRule(rule);
    }

    /** Where the write stands (8a–8f): said above step 5's list, the footer again. */
    setWriteStatus(status: WriteStatus | null): void {
        this.writeStatus = status;
        if (typeof document === 'undefined' || this.ws?.step !== 5) return;
        showWriteStatus(status, this.context());
    }

    /** A button of a write's state (§8 8b, 8d, 8e). */
    private writeAction(action: WriteAction): void {
        switch (action) {
            case 'whom': this.go(3); break;
            case 'backups': this.host.openBackups?.(); break;
            case 'save-tree': this.host.saveTargetFile?.(); break;
            case 'retry': void this.writeNow(); break;
            case 'keep-both': case 'drop-oldest': void this.writeNow(action); break;
        }
    }

    private isCopy(): boolean {
        const ws = this.ws;
        return !!ws && !!this.plan && ws.compared && isCopyOfTarget({ choices: ws.choices, plan: this.plan, counts: planCounts(this.plan) });
    }

    back(): void {
        const ws = this.ws;
        if (!ws || this.written) return;
        if (this.comparing) {
            this.stopCompare();
            return;
        }
        const to = this.isSide(ws.step) ? 5 : previousStep(ws.step, this.path);
        if (to) this.go(to);
    }

    // ==================== RENDER ====================

    /** Draw the whole frame; `focus`: a new step (its task focused and announced). */
    render(focus: boolean): void {
        const ws = this.ws;
        if (!ws || typeof document === 'undefined' || !document.getElementById('merge-modal')) return;
        this.renderHeader();
        this.renderSteps();
        this.renderTask();
        this.renderBody();
        this.renderFooter();
        const validation = document.getElementById('merge-validation-banner');
        if (validation) validation.hidden = ws.step !== 1;
        if (focus) {
            // A new step starts at its top (on a phone the step scrolls as a whole and kept the last step's scroll).
            for (let el = document.getElementById('merge-step-body'); el && el.id !== 'merge-modal'; el = el.parentElement) el.scrollTop = 0;
            document.querySelector<HTMLElement>('#merge-task .merge-step-title')?.focus({ preventScroll: true });
            const { task, state } = this.task();
            // The summary says its counts too: they stand in its list.
            const counts = this.plan && ws.step === 5 ? ` ${countsWords(planCounts(this.plan))}` : '';
            announceText(`${task} ${state}${counts}`);
        }
    }

    renderHeader(): void {
        const ws = this.ws;
        if (!ws) return;
        const title = document.getElementById('merge-title');
        if (title) title.textContent = wizardTitle(ws.choices);
        const route = document.getElementById('merge-route');
        if (route) {
            const text = wizardRoute(ws.choices);
            route.textContent = text;
            route.title = text;
        }
    }

    /**
     * The progress (§1): "Step 2 of 3 · Same people" and a bar per step of
     * the way; pressed, it opens the list of the steps, the done ones lead
     * back. After the write there is no way any more.
     */
    renderSteps(): void {
        const ws = this.ws;
        const nav = document.getElementById('merge-progress');
        if (!ws || !nav) return;
        const W = strings.mergeWizard;
        nav.setAttribute('aria-label', W.stepsNav);
        // While the comparison runs, the way already stands on step 2 (4a).
        const at: WizardStep = this.comparing ? 2 : ws.step;
        nav.dataset.step = String(at);
        nav.hidden = at === 6;
        if (at === 6) {
            nav.classList.remove('is-open');
            nav.innerHTML = '';
            return;
        }
        // Step 2 of a merge with nothing to pair is no longer on the way once the comparison ended.
        const path = this.path.includes(at) || this.isSide(at) ? this.path : [...this.path, at].sort((a, b) => a - b);
        const side = this.isSide(at);
        const here: WizardStep = side ? 5 : at;
        const i = path.indexOf(here) + 1;
        const n = path.length;
        const name = side ? W.stepSide(stepName(5), stepName(at)) : stepName(at);
        const items = path.map(s => {
            const text = `<span class="merge-step-ok" aria-hidden="true">${s < here ? glyph('joined', 12) : ''}</span><span class="merge-step-nm">${escapeHtml(stepName(s))}</span>`;
            // From a step beside the way the summary is one press away as well.
            return s < here && !this.busy || side && s === here
                ? `<li><button type="button" class="merge-step${s < here ? ' is-done' : ''}" data-step="${s}"${side && s === here ? ' aria-current="step"' : ''}>${text}</button></li>`
                : `<li><span class="merge-step${s === here ? ' is-current' : ' is-future'}" data-step="${s}"${s === here ? ' aria-current="step"' : ''}>${text}</span></li>`;
        }).join('');
        const bars = path.map(s => `<span class="merge-bar${s === here ? ' is-current' : s < here ? ' is-done' : ''}"></span>`).join('');
        const open = nav.classList.contains('is-open');
        nav.innerHTML = `<button type="button" class="merge-progress-short" aria-expanded="${open}" aria-controls="merge-step-list" aria-label="${escapeHtml(W.stepOfAria(i, n, name))}" title="${escapeHtml(W.stepsAll)}">`
            + `<span class="merge-progress-short-text">${escapeHtml(W.stepOf(i, n, name))}</span>`
            + `<span class="merge-bars" aria-hidden="true">${bars}</span>${CHEVRON}</button>`
            + `<ol class="merge-step-list" id="merge-step-list">${items}</ol>`;
        const short = nav.querySelector<HTMLButtonElement>('.merge-progress-short')!;
        short.addEventListener('click', () => {
            short.setAttribute('aria-expanded', String(nav.classList.toggle('is-open')));
        });
        nav.querySelectorAll<HTMLButtonElement>('button.merge-step').forEach(b => b.addEventListener('click', () => {
            nav.classList.remove('is-open');
            this.go(Number(b.dataset.step) as WizardStep);
        }));
    }

    /** What the step asks and where it is with it (§2). */
    private task(): TaskLine {
        const ws = this.ws!;
        const state = this.host.state()!;
        const { choices } = ws;
        const env = this.host.step1?.();
        const share = ws.step === 1 && choices.source.kind === 'share' ? env?.shareInfo() ?? null : null;
        const s = share?.summary;
        const plan = this.plan;
        const written = this.written ? this.host.step6?.()?.treeName : undefined;
        const newTree = written ?? (plan ? newTreeName(plan) : undefined);
        return taskLine(ws, plan, {
            comparing: !!this.comparing,
            writing: this.busy && !this.comparing,
            path: this.path,
            pairs: pairTally(state),
            ...(plan && ws.step > 2 ? { whom: { n: planCounts(plan).added, of: newPersons(state, choices).length } } : {}),
            ...(share && s ? {
                share: {
                    date: share.date,
                    // Of unknown protection its counts are no measure (spec 179 K5.3).
                    counts: env?.replyUnknownPrivacy() ? strings.mergeWizard.stateRouteFile
                        : strings.mergeWizard.shareCounts(share.date, s.newPersons, s.changedPersons, shareKindsText(s.fieldKinds), s.toDecide,
                            s.heldBack + s.heldHouses, strings.mergeWizard.shareHeldWhat(s.heldBack, s.heldHouses)),
                },
            } : {}),
            ...(newTree ? { newTree } : {}),
            copy: this.isCopy(),
            overview: ws.step === 2 && overviewShown(state),
            detail: ws.step === 5 && detailShown(state),
        });
    }

    renderTask(): void {
        const box = document.getElementById('merge-task');
        if (!this.ws || !box) return;
        const { task, state, kind } = this.task();
        box.dataset.kind = kind;
        const title = box.querySelector<HTMLElement>('.merge-step-title');
        const line = box.querySelector<HTMLElement>('.merge-task-state');
        // Written only when it differs: the box is a live region, a redraw says nothing again.
        if (title && title.textContent !== task) title.textContent = task;
        if (line && line.textContent !== state) line.textContent = state;
        this.renderFootNote();
    }

    /** "Nothing has been written yet." in the footer; after the write, when it was. */
    private renderFootNote(): void {
        const el = document.getElementById('merge-foot-note');
        const at = this.ws?.choices.writtenAt;
        if (el) el.textContent = this.written && at ? strings.mergeWizard.writtenAt(writtenWhen(at)) : strings.mergeWizard.nothingYet;
    }

    /** The question that waits and its answers, above the footer; the primary button gives way to them (§3). */
    private renderAnswer(): void {
        const box = document.getElementById('merge-answer');
        if (!box) return;
        const a = this.answer;
        box.hidden = !a;
        document.getElementById('merge-modal')?.classList.toggle('is-asking', !!a);
        box.innerHTML = `<span id="merge-answer-q" class="merge-answer-q">${escapeHtml(a?.question ?? '')}</span>`;
        for (const o of a?.options ?? []) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'secondary merge-dec';
            b.dataset.dec = o.key;
            b.innerHTML = `<span class="merge-dec-t">${escapeHtml(o.label)}</span>`
                + (o.kbd ? `<span class="kbd" aria-hidden="true">${escapeHtml(o.kbd)}</span>` : '')
                + `<span class="merge-dec-sub">${escapeHtml(o.sub)}</span>`;
            if (o.kbd) b.setAttribute('aria-keyshortcuts', o.kbd);
            if (o.pressed !== undefined) b.setAttribute('aria-pressed', String(o.pressed));
            b.addEventListener('click', () => o.act());
            box.appendChild(b);
        }
        if (a?.aside) {
            const { label, act } = a.aside;
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'link-button merge-answer-aside';
            b.textContent = label;
            b.addEventListener('click', () => act());
            box.appendChild(b);
        }
    }

    /** The step asks a question (or none waits any more): its answers and the footer at once, before the step sets its focus. */
    private ask(question: string | null, options: readonly AnswerOption[] = [], aside?: AnswerAside): void {
        this.answer = question === null ? null : { question, options, ...(aside ? { aside } : {}) };
        this.renderAnswer();
        this.renderTask();
        this.renderFooter();
    }

    private context(): StepContext {
        const ws = this.ws!;
        return {
            step: ws.step,
            state: this.host.state()!,
            choices: ws.choices,
            plan: this.plan,
            counts: this.plan ? planCounts(this.plan) : null,
            compared: ws.compared,
            update: change => this.update(change),
            ask: (question, options, aside) => this.ask(question, options, aside),
            ...(this.host.step2 ? { step2: this.host.step2() } : {}),
            ...(this.host.step1 ? { step1: this.host.step1() } : {}),
            step5: {
                savePlan: () => { if (this.plan) this.host.savePlan?.(this.plan); },
                status: this.writeStatus,
                act: action => this.writeAction(action),
                open: step => {
                    // Choosing people of a new tree puts step 3 on its way.
                    if (step === 3 && ws.choices.mode === 'new' && !ws.choices.pickPeople) this.update({ pickPeople: true });
                    this.go(step);
                },
            },
            ...(this.written && this.host.step6?.() ? { step6: this.host.step6()! } : {}),
        };
    }

    renderBody(): void {
        const ws = this.ws;
        const body = document.getElementById('merge-step-body');
        if (!ws || !body) return;
        // Today's GEDCOM summary goes home before any body is drawn: step 1 takes it again.
        parkGedcomSummary();
        // A step that asks says so while it is drawn.
        this.answer = null;
        this.renderAnswer();
        if (this.comparing) {
            body.dataset.step = 'compare';
            this.renderComparing(body);
            return;
        }
        body.dataset.step = String(ws.step);
        const ctx = this.context();
        switch (ws.step) {
            case 1: renderStep1(body, ctx); break;
            case 2: renderStep2(body, ctx); break;
            case 3: renderStep3(body, ctx); break;
            case 4: renderStep4(body, ctx); break;
            case 5: renderStep5(body, ctx); break;
            case 6: renderStep6(body, ctx); break;
        }
    }

    /**
     * The comparison runs (4a, K3.5): "Comparing people…", the bar, "a of n
     * people of the tree t · about eta left", the note and Stop. Updated in
     * place by `compareProgress`.
     */
    private renderComparing(body: HTMLElement): void {
        const W = strings.mergeWizard;
        body.innerHTML = `<div class="merge-comparing" aria-busy="true">`
            + `<div class="merge-comparing-head">${busySpinHtml(16)}<span class="merge-comparing-t">${escapeHtml(W.comparing)}</span></div>`
            + barHtml(0, { cls: 'merge-comparing-bar', attrs: `role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-label="${escapeHtml(W.comparing)}"` })
            + `<p class="merge-comparing-of" aria-live="polite"></p>`
            + `<p class="merge-comparing-note">${escapeHtml(W.comparingNote)}</p>`
            + `<button type="button" class="secondary merge-compare-stop" id="merge-compare-stop">${escapeHtml(W.stop)}</button>`
            + '</div>';
        body.querySelector<HTMLButtonElement>('#merge-compare-stop')?.addEventListener('click', () => this.stopCompare());
        this.compareProgress(0, 0);
    }

    /** A part of the comparison done: the bar, the count and the time left. */
    private compareProgress(done: number, total: number): void {
        const run = this.comparing;
        if (!run || typeof document === 'undefined') return;
        const W = strings.mergeWizard;
        if (total > 0) run.share = Math.min(1, done / total);
        const bar = document.querySelector<HTMLElement>('#merge-step-body .merge-comparing-bar');
        if (bar) {
            setBarShare(bar, run.share);
            bar.setAttribute('aria-valuenow', String(Math.round(run.share * 100)));
        }
        const line = document.querySelector<HTMLElement>('#merge-step-body .merge-comparing-of');
        if (!line) return;
        const ws = this.ws;
        const elapsed = Date.now() - run.started;
        // The time left once a part of the work shows its pace.
        const left = run.share >= 0.02 && elapsed >= 300 ? Math.max(1, Math.round(elapsed * (1 - run.share) / run.share / 1000)) : null;
        const a = Math.round(run.share * run.treePersons);
        line.textContent = left === null
            ? W.comparingOfNoEta(a, run.treePersons, ws?.choices.targetName ?? '')
            : W.comparingOf(a, run.treePersons, ws?.choices.targetName ?? '', W.etaShort(left));
    }

    /** The primary button: its words and what it does; null while a question waits for its answer. */
    primary(): Primary | null {
        const ws = this.ws;
        if (!ws) return null;
        const env = ws.step === 1 ? this.host.step1?.() : undefined;
        const n = this.plan ? planCounts(this.plan) : null;
        const failed = this.writeStatus?.kind === 'failed' || this.writeStatus?.kind === 'backupFailed';
        return primaryAction(ws, this.plan, {
            comparing: !!this.comparing,
            writing: this.busy && !this.comparing,
            written: this.written,
            path: this.path,
            asking: !!this.answer,
            copy: this.isCopy(),
            encrypted: !!env?.encLocked(),
            live: !ws.choices.targetTreeId && !!env?.targets().some(t => t.block === 'live'),
            failed,
            // Into a new tree (K6.3): a copy of the target with the import.
            ...(n ? { counts: { added: n.added, joined: n.joined, newTree: ws.choices.mode === 'new' ? n.added : (this.plan?.target.persons ?? 0) + n.added } } : {}),
        });
    }

    renderFooter(): void {
        const ws = this.ws;
        if (!ws) return;
        const W = strings.mergeWizard;
        const next = document.getElementById('merge-next') as HTMLButtonElement | null;
        const why = document.getElementById('merge-next-why');
        const back = document.getElementById('merge-back') as HTMLButtonElement | null;
        const later = document.getElementById('merge-save-later') as HTMLButtonElement | null;
        const p = this.primary();
        if (next) {
            next.hidden = !p;
            next.disabled = !p?.enabled;
            const label = p?.label ?? '';
            const spin = p?.action === 'busy';
            if (next.textContent !== label || !!next.querySelector('.busy-spin') !== spin) {
                next.innerHTML = `${spin ? `${busySpinHtml(14)} ` : ''}<span>${escapeHtml(label)}</span>`;
            }
        }
        if (why) {
            why.textContent = p?.why ?? '';
            why.hidden = !p?.why;
        }
        if (back) {
            back.textContent = W.back;
            // While comparing, Back stops the comparison (step 1 again). Written: no way back (§9).
            // From a step beside the way the primary button already leads back.
            back.hidden = this.written || !this.comparing && (this.isSide(ws.step) && p?.action === 'summary' || !previousStep(ws.step, this.path));
            back.disabled = this.busy && !this.comparing;
        }
        // Step 1 before the comparison has nothing to save: Cancel stands
        // where Save for later stands later on (ZADANI_DEV §2).
        const nothingYet = ws.step === 1 && !ws.compared && !this.comparing;
        const cancel = document.getElementById('merge-cancel') as HTMLButtonElement | null;
        // An empty import has only Close (13a).
        if (cancel) cancel.hidden = !nothingYet || ws.choices.source.persons === 0;
        if (later) {
            // Written (§9): the link saves the list of what happened (Save the list…), nothing waits for later.
            later.textContent = this.written ? W.savePlan : strings.merge.closeSave;
            later.hidden = nothingYet;
            later.disabled = this.busy;
        }
    }
}

/** Close the open list of steps and give the focus back to its button (Esc); true when one was open. */
export function closeStepList(): boolean {
    const nav = document.getElementById('merge-progress');
    if (!nav?.classList.contains('is-open')) return false;
    nav.classList.remove('is-open');
    const short = nav.querySelector<HTMLElement>('.merge-progress-short');
    short?.setAttribute('aria-expanded', 'false');
    short?.focus();
    return true;
}
