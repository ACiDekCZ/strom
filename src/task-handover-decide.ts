/**
 * The agent decides a result (spec 201 §2.11), without the DOM: when it is worth starting, what it left to a person and
 * why, and the sentences of how it ended. The research writes; nothing here turns a proposal into a request.
 */

import { askedNew, newCount, writtenWords, type AcceptChoices } from './task-handover-accept.js';
import type { HandoverDecision, HandoverPlan, HandoverReview, HandoverWritten } from './task-handover.js';
import { getStringsForLang, type Language } from './strings.js';

const words = (lang: Language) => getStringsForLang(lang).live.handover;

export type LeftWhy = HandoverReview['left'][number]['why'];

/** Whose result it is, as the setting tells them apart. */
export const handoverSource = (plan: Pick<HandoverPlan, 'result'>): 'own' | 'other' => (plan.result.from.kind === 'computer' ? 'own' : 'other');

/** Whether there is anything for the agent to decide: conflicts and searches always wait for a person. */
export const autoWorth = (plan: HandoverPlan): boolean => newCount(plan) + plan.changes.length + plan.same.length > 0;

/** What is left to a person in the plan read after the agent's write. */
export interface AutoLeft { n: number; same: number; changes: number; mismatch: number; fresh: number }

/** At how many of the conflicts the agent proposed something: "unsure" is no proposal, nor one the research moved past. */
export function conflictsProposed(v: HandoverReview | null, conflicts: ReadonlySet<string>): number {
    return new Set((v?.proposals ?? []).filter(p => conflicts.has(p.key) && p.valid && p.choice !== 'later').map(p => p.key)).size;
}

/** `conflicts`: the keys of the conflicts, said on their own. Items named as left that the plan does not hold only count. */
export function autoLeft(plan: HandoverPlan, left: HandoverReview['left'], conflicts: ReadonlySet<string> = new Set()): AutoLeft {
    const why = new Map(left.map(l => [l.key, l.why]));
    const mismatch = plan.new.filter(n => why.get(n.key) === 'mismatch').length;
    // A new person who may be one of the tree is left once: as the question.
    const fresh = newCount(plan) - askedNew(plan).size;
    const here = fresh + plan.changes.length + plan.same.length;
    const n = here || left.filter(l => !conflicts.has(l.key)).length;
    return { n, same: plan.same.length, changes: plan.changes.length, mismatch, fresh: fresh - mismatch };
}

/** The decisions of the agent that stand; a person's own have no place in what it wrote. */
export const agentDecisions = (list: readonly HandoverDecision[]): HandoverDecision[] => list.filter(d => d.by === 'agent' && !!d.choice && d.choice !== 'later');

/** "The agent wrote 6 new and 1 change and did not take over 1 change. 2 left to decide: …" */
export function autoDoneText(written: HandoverWritten, decided: readonly HandoverDecision[], left: AutoLeft, lang: Language): string {
    const L = words(lang);
    const skipped = decided.filter(d => d.choice === 'skip').length;
    const what = L.autoLeftWhat(left.same, left.changes, left.mismatch, left.fresh);
    return L.autoDone(writtenWords({ new: written.new, changes: written.changes }, lang), skipped ? L.sumChanges(skipped) : '', left.n, what);
}

/** What was done with one item, in words, and whether it went in. */
export function decidedWord(d: HandoverDecision, lang: Language): { text: string; on: boolean } {
    const L = words(lang);
    if (d.choice === 'skip' || d.choice === 'now') return { text: L.decidedSkip, on: false };
    return { text: d.choice === 'same' ? L.decidedSame : d.choice === 'other' ? L.decidedOther : L.decidedTake, on: true };
}

/** The label of an item left to a person; '' says itself otherwise (a scan that does not match, a proposal that fell). */
export function leftTag(why: LeftWhy | undefined, lang: Language): string {
    const L = words(lang);
    return why === 'person' ? L.tagWaits : why === 'later' ? L.tagUnsure : why === 'unreviewed' ? L.tagUnreviewed : '';
}

/**
 * Whether a new item can be left out by itself: only a detail of a person or a family. A record (a source, a person)
 * comes with what is saved; the research refuses it named as left out.
 */
export const aloneNew = (n: Pick<HandoverPlan['new'][number], 'kind'>): boolean => n.kind === 'fact';

/** The records left that only serve others: they are no reason to save anything. */
const LEANT_ON: ReadonlySet<string> = new Set(['source', 'media', 'input', 'place', 'repository', 'recordset']);

/** The new items left that nobody said yes to: unticked until a person ticks them. */
export function leftUnticked(plan: Pick<HandoverPlan, 'new'>, hand: ReadonlySet<string>): string[] {
    return plan.new.filter(n => aloneNew(n) && !hand.has(n.key)).map(n => n.key);
}

/** Whether the rest can be saved: something of it was chosen, by a person or filled in for them to confirm. */
export function restChosen(plan: HandoverPlan, c: AcceptChoices, hand: ReadonlySet<string>): boolean {
    const asked = askedNew(plan);
    return plan.new.some(x => !aloneNew(x) && !LEANT_ON.has(x.kind) && !asked.has(x.key)) || plan.changes.some(x => c.take.has(x.key) || hand.has(x.key)) || plan.new.some(x => hand.has(x.key)) || plan.same.some(x => ['same', 'other'].includes(c.same.get(x.key) ?? ''));
}
