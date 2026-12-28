/**
 * Deciding several at once in "What waits" (spec 174 U4 §6): the picked ones
 * of a research — only of one group at a time (conflicts, hypotheses or the
 * tasks to reconsider, spec 194 U4 §3), at
 * most DECIDE_BULK_MAX —, what the choice does to the tree said beforehand,
 * the items as they go to the research (postDecideBulk), and what became of
 * each (decided, already decided, not possible, failed). Pure: the waiting
 * items, the names and the answers come in from the UI.
 */

import type { LiveWaiting, ReviewProposal } from './research-link.js';
import {
    DECIDE_BULK_MAX, DecideBulkEntry, DecideBulkItem, DecidedHow, DecideResult,
} from './research-decide.js';
import { strings } from './strings.js';

/** The groups a selection is made in: the conflicts decided by a side, the hypotheses, or the tasks to reconsider. */
export type DecideGroup = 'conflicts' | 'hypotheses' | 'review';

/**
 * One choice for all picked: the app's side / the research's side; the agent's proposals / leave open; a task to
 * reconsider as proposed / kept / given up (`keep` is the app's side of a conflict, or a task kept).
 */
export type DecideChoice = 'keep' | 'take' | 'accept' | 'leave' | 'proposal' | 'drop';

/** The choices of a group, the first one chosen by default. */
export function decideChoices(group: DecideGroup): readonly DecideChoice[] {
    return group === 'conflicts' ? ['keep', 'take'] : group === 'review' ? ['proposal', 'keep', 'drop'] : ['accept', 'leave'];
}

/** The group a waiting item is picked in (null: not decided at once). */
export function decideGroupOf(w: Pick<LiveWaiting, 'kind' | 'conflict'>): DecideGroup | null {
    if (w.kind === 'conflict') return w.conflict?.take ? 'conflicts' : null;
    if (w.kind === 'hypothesis') return 'hypotheses';
    return null;
}

// ==================== THE SELECTION ====================

/** The picked ones of a research: of one group (null: none picked). */
export interface DecideSelection {
    group: DecideGroup | null;
    ids: ReadonlySet<string>;
}

const selections = new Map<string, { group: DecideGroup; ids: Set<string> }>();
const EMPTY: DecideSelection = { group: null, ids: new Set() };

/** The picked ones of a research (one choice for the overview and "What waits"). */
export function decideSelection(researchId: string): DecideSelection {
    const s = selections.get(researchId.toLowerCase());
    return s && s.ids.size > 0 ? { group: s.group, ids: s.ids } : EMPTY;
}

/** The picked ones reached the most decided at once: no more can be picked. */
export function decideSelectionFull(researchId: string): boolean {
    return decideSelection(researchId).ids.size >= DECIDE_BULK_MAX;
}

/** Another group than this one has picked ones: its boxes are switched off. */
export function decideOtherGroup(researchId: string, group: DecideGroup): boolean {
    const g = decideSelection(researchId).group;
    return g !== null && g !== group;
}

/**
 * Pick (or drop) one of a group; false when it cannot be picked: another group has picked ones, or the most
 * decided at once is reached.
 */
export function toggleDecideSelection(researchId: string, group: DecideGroup, id: string, on: boolean): boolean {
    const k = researchId.toLowerCase();
    const s = selections.get(k);
    if (!on) {
        if (s?.group === group) s.ids.delete(id);
        if (s && s.ids.size === 0) selections.delete(k);
        return true;
    }
    if (s && s.ids.size > 0 && s.group !== group) return false;
    if (s?.ids.has(id)) return true;
    if ((s?.ids.size ?? 0) >= DECIDE_BULK_MAX) return false;
    if (s && s.group === group) s.ids.add(id);
    else selections.set(k, { group, ids: new Set([id]) });
    return true;
}

/** "Select all in {group}": these (in their order) up to the most decided at once; none while another group has some. */
export function selectAllDecide(researchId: string, group: DecideGroup, ids: readonly string[]): void {
    for (const id of ids) {
        if (decideSelectionFull(researchId)) break;
        if (!toggleDecideSelection(researchId, group, id, true)) break;
    }
}

/** Keep only the picked ones of a group that can still be picked (decided meanwhile, gone from the list). */
export function pruneDecideSelection(researchId: string, group: DecideGroup, pickable: ReadonlySet<string>): void {
    const k = researchId.toLowerCase();
    const s = selections.get(k);
    if (!s || s.group !== group) return;
    for (const id of [...s.ids]) if (!pickable.has(id)) s.ids.delete(id);
    if (s.ids.size === 0) selections.delete(k);
}

/** Forget the picked ones (of a group only when given; a research, or all). */
export function clearDecideSelection(researchId?: string, group?: DecideGroup): void {
    if (researchId === undefined) {
        selections.clear();
        return;
    }
    const k = researchId.toLowerCase();
    if (!group || selections.get(k)?.group === group) selections.delete(k);
}

// ==================== WHAT THE CHOICE DOES ====================

/** A picked conflict as the summary and the request need it. */
export interface DecideConflictEntry {
    kind: 'conflict';
    id: string;
    /** NAME, SEX, NPFX, NSFX, FAMC, PERSON, or "value". */
    fact: string;
    /** PERSON: what each side does to the person. */
    sides?: { user: 'keep' | 'remove'; research: 'keep' | 'remove' };
    /** Something deleted in the app (not a person): the app's side takes it off the research too, the research's keeps it. */
    gone?: true;
    /** A value an older window sent over a newer one here: the app's side is that older value. */
    older?: true;
    /** The person's name as shown here (a living one shielded). */
    name: string;
}

/** A picked hypothesis: whether the agent proposes (a version, or no version holds). */
export interface DecideHypothesisEntry {
    kind: 'hypothesis';
    id: string;
    proposal: boolean;
}

/** A picked task to reconsider: the agent's proposal (null: none), a person's task. */
export interface DecideReviewEntry {
    kind: 'review';
    id: string;
    proposal: ReviewProposal['do'] | null;
    human: boolean;
}

export type DecideEntry = DecideConflictEntry | DecideHypothesisEntry | DecideReviewEntry;

/** What a task to reconsider becomes. */
export type ReviewAct = ReviewProposal['do'];

/** The order the acts are counted in (the confirmation, the bar). */
export const REVIEW_ACTS: readonly ReviewAct[] = ['keep', 'reword', 'drop', 'merge', 'restore'];

/**
 * What a choice does to a task to reconsider (spec 194 U4 §3): its act, or why it is skipped — a person's task is
 * given up (or merged) only one by one, in its row (N7, the research's V4); "As proposed" skips one without a proposal.
 */
export function reviewEntryAct(e: DecideReviewEntry, choice: DecideChoice): { act: ReviewAct } | { skip: 'review.human' | 'review.no-proposal' } {
    if (choice === 'keep') return { act: 'keep' };
    if (choice === 'drop') return e.human ? { skip: 'review.human' } : { act: 'drop' };
    if (!e.proposal) return { skip: 'review.no-proposal' };
    if (e.human && (e.proposal === 'drop' || e.proposal === 'merge')) return { skip: 'review.human' };
    return { act: e.proposal };
}

/** The side a conflict choice takes. */
export function choiceTake(choice: DecideChoice): 'user' | 'research' {
    return choice === 'take' ? 'research' : 'user';
}

/** The choice deletes this person (PERSON: the side taken removes them). */
export function entryRemoves(e: DecideEntry, choice: DecideChoice): boolean {
    if (e.kind !== 'conflict' || e.fact.trim().toUpperCase() !== 'PERSON' || !e.sides) return false;
    return e.sides[choiceTake(choice)] === 'remove';
}

/** What a choice does to the picked ones, counted (DEV §6 "the summary beforehand"). */
export interface DecideBatchSummary {
    choice: DecideChoice;
    /** Children whose parents are decided (FAMC): staying in the app's families, or moving to another. */
    children: number;
    /** People deleted (by name) and people staying in the tree (PERSON). */
    removed: string[];
    kept: string[];
    /** Things deleted here taken off the research too, or kept there (they come back here). */
    gone?: number;
    /** Values written from the app, or changed here. */
    values: number;
    /** The tree changes once the research's version is loaded: a backup is saved first. */
    backup: boolean;
    /** Hypotheses: how many have no proposal (skipped with "Accept the agent's proposals"), of how many. */
    skipped: number;
    of: number;
    /**
     * Tasks to reconsider: how many become what, the ones that go (in their order), the ones skipped as a person's
     * task, the ones skipped without a proposal.
     */
    review?: { by: Partial<Record<ReviewAct, number>>; tasks: string[]; human: string[]; none: string[] };
}

export function decideBatchSummary(entries: readonly DecideEntry[], choice: DecideChoice): DecideBatchSummary {
    const sum: DecideBatchSummary = { choice, children: 0, removed: [], kept: [], values: 0, backup: false, skipped: 0, of: entries.length };
    for (const e of entries) {
        if (e.kind === 'hypothesis') {
            if (choice === 'accept' && !e.proposal) sum.skipped++;
            continue;
        }
        if (e.kind === 'review') {
            const r = sum.review ??= { by: {}, tasks: [], human: [], none: [] };
            const what = reviewEntryAct(e, choice);
            if ('act' in what) {
                r.by[what.act] = (r.by[what.act] ?? 0) + 1;
                r.tasks.push(e.id);
            } else (what.skip === 'review.human' ? r.human : r.none).push(e.id);
            continue;
        }
        const fact = e.fact.trim().toUpperCase();
        if (e.gone) sum.gone = (sum.gone ?? 0) + 1;
        else if (fact === 'FAMC') sum.children++;
        else if (fact === 'PERSON') (entryRemoves(e, choice) ? sum.removed : sum.kept).push(e.name);
        else sum.values++;
    }
    sum.backup = choice === 'take' || sum.removed.length > 0;
    return sum;
}

/** What tasks to reconsider become, counted ("Keep 1 · Reword 1 · Drop 1 · Merge 1"; '' when none). */
export function reviewPartsText(by: Partial<Record<ReviewAct, number>>): string {
    const k = strings.research.reconsider;
    const word = (a: ReviewAct): string => a === 'keep' ? k.keep : a === 'reword' ? k.reword : a === 'drop' ? strings.research.drop
        : a === 'merge' ? k.mergeWord : k.restore;
    return REVIEW_ACTS.filter(a => (by[a] ?? 0) > 0).map(a => `${word(a)} ${by[a]}`).join(' · ');
}

/** The summary in words ('' when it says nothing). */
export function decideBatchSummaryText(sum: DecideBatchSummary): string {
    const k = strings.conflict;
    if (sum.review) {
        const r = sum.review;
        const said = [
            r.none.length ? k.decideSkip(r.none.length, sum.of) : '',
            r.human.length ? strings.research.reconsider.skipHumanPick(r.human) : '',
        ].filter(Boolean).join(' ');
        const parts = reviewPartsText(r.by);
        return parts && said ? `${parts}. ${said}` : parts || said;
    }
    if (sum.choice === 'accept') return sum.skipped > 0 ? k.decideSkip(sum.skipped, sum.of) : '';
    if (sum.choice === 'leave') return '';
    const take = sum.choice === 'take';
    const parts: string[] = [];
    if (sum.children) parts.push(take ? k.bulkChildrenTake(sum.children) : k.bulkChildrenKeep(sum.children));
    if (sum.removed.length) parts.push(k.bulkRemoved(sum.removed.length, sum.removed));
    if (sum.kept.length) parts.push(k.bulkKept(sum.kept.length, sum.kept));
    if (sum.gone) parts.push(take ? k.bulkGoneKept(sum.gone) : k.bulkGoneRemoved(sum.gone));
    if (sum.values) parts.push(take ? k.bulkValuesTake(sum.values) : k.bulkValuesKeep(sum.values));
    const text = parts.length ? `${k.bulkJoin(parts)}.` : '';
    return sum.backup ? [text, k.bulkBackup].filter(Boolean).join(' ') : text;
}

/**
 * The items as they go (postDecideBulk): a conflict by the side chosen (a person deleted only with `confirm:
 * "remove"`, asked beforehand); a hypothesis the agent's proposal (one without is skipped) or left open.
 */
export function decideBulkItems(entries: readonly DecideEntry[], choice: DecideChoice): DecideBulkItem[] {
    const out: DecideBulkItem[] = [];
    for (const e of entries) {
        if (e.kind === 'review') continue;
        if (e.kind === 'conflict') {
            if (choice !== 'keep' && choice !== 'take') continue;
            out.push({ kind: 'conflict', id: e.id, body: { take: choiceTake(choice), ...(entryRemoves(e, choice) ? { confirm: 'remove' as const } : {}) } });
        } else if (choice === 'leave') {
            out.push({ kind: 'hypothesis', id: e.id, body: { keepOpen: true } });
        } else if (choice === 'accept' && e.proposal) {
            out.push({ kind: 'hypothesis', id: e.id, body: { proposed: true } });
        }
    }
    return out;
}

// ==================== WHAT BECAME OF EACH ====================

/** An item of a run: on its way, decided, decided meanwhile elsewhere, refused by the research, or no answer. */
export type DecideItemState = 'running' | 'done' | 'already' | 'refused' | 'failed';

export interface DecideItemOutcome {
    state: DecideItemState;
    /** already: how it was decided; refused: why, in the research's words (or ours). */
    decided?: DecidedHow;
    reason?: string;
}

const ALREADY = new Set(['conflict.decided', 'hypothesis.decided', 'conflict.none', 'hypothesis.none']);
const REFUSED = new Set(['conflict.refused', 'conflict.no-edit', 'conflict.removes', 'hypothesis.stays', 'hypothesis.no-proposal',
    'hypothesis.no-variant', 'device.computer-only', 'device.body']);

/** What an answer of one item means for its row. */
export function decideItemOutcome(result: DecideResult): DecideItemOutcome {
    if (result.ok) return { state: 'done' };
    if (ALREADY.has(result.code)) return { state: 'already', ...(result.decided ? { decided: result.decided } : {}) };
    if (REFUSED.has(result.code)) {
        const k = strings.conflict;
        const reason = result.reason || (result.reasonCode ? k.refused[result.reasonCode] ?? '' : '') || k.refusedPlain;
        return { state: 'refused', reason: reason.replace(/\.$/, '') };
    }
    return { state: 'failed' };
}

/** A run of the bar (one per research): what was asked, and each item's state. */
export interface DecideBatchRun {
    group: DecideGroup;
    choice: DecideChoice;
    ids: string[];
    items: Map<string, DecideItemOutcome>;
    running: boolean;
    /** What each item was called in "What waits" as the run started (its row there may go once decided). */
    labels: Map<string, string>;
    /** Its notice was closed (×, or the overview closed) since the run ended: no longer said. */
    closed: boolean;
    /** The notice is unfolded: what did not go through, with its reason. */
    open: boolean;
}

const runs = new Map<string, DecideBatchRun>();

export function decideBatchRun(researchId: string): DecideBatchRun | null {
    return runs.get(researchId.toLowerCase()) ?? null;
}

/** A run started: each item on its way (it replaces the run before and its rows' states). */
export function startDecideBatchRun(researchId: string, group: DecideGroup, choice: DecideChoice, ids: readonly string[],
    labels?: ReadonlyMap<string, string>): DecideBatchRun {
    const run: DecideBatchRun = { group, choice, ids: [...ids], items: new Map(ids.map(id => [id, { state: 'running' as const }])), running: true,
        labels: new Map(labels ?? []), closed: false, open: false };
    runs.set(researchId.toLowerCase(), run);
    return run;
}

/**
 * The research answered: each item's state (an item not answered failed); only the failed ones stay picked, for
 * "Try again" (decided, decided meanwhile and refused ones would not change by asking again).
 */
export function finishDecideBatchRun(researchId: string, results: readonly DecideBulkEntry[] | null, whole?: DecideResult): DecideBatchRun | null {
    const run = decideBatchRun(researchId);
    if (!run) return null;
    const by = new Map((results ?? []).map(e => [e.id, e.result]));
    for (const id of run.ids) {
        const r = by.get(id) ?? whole;
        run.items.set(id, r ? decideItemOutcome(r) : { state: 'failed' });
    }
    run.running = false;
    for (const [id, o] of run.items) if (o.state !== 'failed') toggleDecideSelection(researchId, run.group, id, false);
    return run;
}

/** A run's counts for its summary ("Decided 2 of 4 · 1 already decided elsewhere · 1 not possible"). */
export function decideBatchCounts(run: DecideBatchRun): { done: number; already: number; refused: number; failed: number; of: number } {
    const c = { done: 0, already: 0, refused: 0, failed: 0, of: run.ids.length };
    for (const o of run.items.values()) if (o.state !== 'running') c[o.state]++;
    return c;
}

/**
 * The items of a research's last run that did not go through (decided meanwhile elsewhere, refused, failed), in the
 * run's order: once it ended, until its notice or the overview is closed. A run written whole has none: its toast
 * says it, nothing of it stays in "What waits".
 */
export function decideBatchProblems(researchId: string): string[] {
    const run = decideBatchRun(researchId);
    if (!run || run.running || run.closed) return [];
    return run.ids.filter(id => run.items.get(id)?.state !== 'done');
}

/** The overview closed: the ended runs' notices are no longer said (rows that stay keep their lines). */
export function closeDecideBatchRuns(): void {
    for (const run of runs.values()) if (!run.running) run.closed = true;
}

/** Forget the run (a research, or all). */
export function clearDecideBatchRun(researchId?: string): void {
    if (researchId === undefined) runs.clear();
    else runs.delete(researchId.toLowerCase());
}
