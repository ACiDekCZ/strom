/**
 * The agent's look at a result (spec 201 §6, §2.10), without the DOM: what it can look at, how its proposals fill the
 * choices in, what a person changed and what no longer holds. A proposal only fills a choice in; what goes to the
 * research are the choices of the overview, by a person's one click (`acceptBody`).
 */

import { chooseChanges, chooseSame, chooseSkip, changeTakeable, planFieldWord, planItemTitle, sourceText, type AcceptChoices } from './task-handover-accept.js';
import type { HandoverChoice, HandoverPlan, HandoverProposal, HandoverReview, PlanChange, PlanConflict, PlanNew, PlanSame } from './task-handover.js';
import { getStringsForLang, type Language } from './strings.js';

/** What a person decided by hand; the agent never writes over it. */
export type ReviewByHand = ReadonlySet<string>;

type Kind = 'new' | 'change' | 'same' | 'conflict';

const CHOICES_OF: Readonly<Record<Kind, readonly HandoverChoice[]>> = {
    new: ['take', 'skip'], change: ['take', 'skip', 'later'], same: ['same', 'other', 'later'], conflict: ['now', 'proposed', 'later'],
};

/** New items it does not look at even with a scan: other items stand on them. */
const NOT_REVIEWED: ReadonlySet<string> = new Set(['source', 'person', 'search']);

/** Whether the agent is at it (or waits for its turn). */
export const reviewRuns = (r: { state: string } | null | undefined): boolean => r?.state === 'queued' || r?.state === 'running';

/** The items it looks at: each change, person and conflict, and a new detail that has a scan. A source or a person is none. */
export function reviewItems(plan: HandoverPlan): { key: string; kind: Kind }[] {
    return [
        ...plan.new.filter(n => n.scan && !NOT_REVIEWED.has(n.kind)).map(n => ({ key: n.key, kind: 'new' as const })),
        ...plan.changes.map(c => ({ key: c.key, kind: 'change' as const })), ...plan.same.map(s => ({ key: s.key, kind: 'same' as const })),
        ...plan.conflicts.map(c => ({ key: c.key, kind: 'conflict' as const })),
    ];
}

export const reviewCount = (plan: HandoverPlan): number => reviewItems(plan).length;

/** The proposals that are for an item of this plan and say something its kind can be; any other is no proposal. */
export function planProposals(plan: HandoverPlan, r: HandoverReview | null): Map<string, HandoverProposal> {
    const kinds = new Map(reviewItems(plan).map(i => [i.key, i.kind]));
    const out = new Map<string, HandoverProposal>();
    for (const p of r?.proposals ?? []) {
        const kind = kinds.get(p.key);
        if (kind && CHOICES_OF[kind].includes(p.choice)) out.set(p.key, p);
    }
    return out;
}

/** What is chosen at an item now, in the agent's words; null: nothing yet, or an item nothing is chosen at (a conflict). */
function chosen(kind: Kind, key: string, c: AcceptChoices): HandoverChoice | null {
    if (kind === 'same') return c.same.get(key) ?? null;
    if (kind === 'change') return c.take.has(key) ? 'take' : 'skip';
    return kind === 'new' ? (c.skip.has(key) ? 'skip' : 'take') : null;
}

/**
 * The choices with the proposals filled in, except where a person decided. A proposal that no longer holds takes its
 * choice back. Doing it again with the same review changes nothing.
 */
export function fillReview(plan: HandoverPlan, r: HandoverReview | null, c: AcceptChoices, hand: ReviewByHand): AcceptChoices {
    let out = c;
    const changes = new Map(plan.changes.map(x => [x.key, x]));
    const people = new Set(plan.same.map(x => x.key));
    const fresh = new Set(plan.new.map(x => x.key));
    for (const [key, p] of planProposals(plan, r)) {
        if (hand.has(key)) continue;
        const change = changes.get(key);
        if (change) out = chooseChanges(out, [key], p.valid && p.choice === 'take' && changeTakeable(change));
        else if (people.has(key)) {
            if (p.valid) out = chooseSame(out, key, p.choice as 'same' | 'other' | 'later');
            else if (out.same.has(key)) {
                const same = new Map(out.same);
                same.delete(key);
                out = { ...out, same };
            }
        } else if (fresh.has(key)) out = chooseSkip(out, key, p.valid && p.choice === 'skip');
    }
    // Not all of the new is here yet: one that does not match its scan is left out until it is seen.
    if (plan.newMore > 0) {
        const known = new Set([...changes.keys(), ...people, ...fresh, ...plan.conflicts.map(x => x.key)]);
        for (const p of r?.proposals ?? []) if (!known.has(p.key) && !hand.has(p.key)) out = chooseSkip(out, p.key, p.valid && p.choice === 'skip');
    }
    return out;
}

/** How an item stands with the agent. */
export type ItemReview =
    /** Not looked at, or nothing is said of it. */
    | { state: 'none' }
    /** Its turn is still to come. */
    | { state: 'waiting' }
    /** The agent was asked about it and said nothing. */
    | { state: 'unreviewed' }
    /** As the agent proposed; `later`: it was not sure. */
    | { state: 'agent'; proposal: HandoverProposal }
    /** A person chose otherwise. */
    | { state: 'changed'; proposal: HandoverProposal }
    /** The research (or the result) changed since; the choice is empty unless a person made it. */
    | { state: 'invalid'; proposal: HandoverProposal };

/** `asked`: the items the running look was asked for; null: all of them, or not known. */
export function itemReview(plan: HandoverPlan, r: HandoverReview | null, c: AcceptChoices, hand: ReviewByHand, key: string, asked: ReadonlySet<string> | null = null): ItemReview {
    const item = reviewItems(plan).find(i => i.key === key);
    if (!item || !r) return { state: 'none' };
    const proposal = planProposals(plan, r).get(key);
    const waits = reviewRuns(r) && (!asked || asked.has(key));
    if (!proposal || (!proposal.valid && waits && asked)) return hand.has(key) ? { state: 'none' } : { state: waits ? 'waiting' : !proposal && r.skipped.includes(key) && !reviewRuns(r) ? 'unreviewed' : 'none' };
    if (!proposal.valid) return { state: 'invalid', proposal };
    const now = chosen(item.kind, key, c);
    const same = now === null || now === proposal.choice || (proposal.choice === 'later' && item.kind === 'change' && !hand.has(key));
    return { state: same ? 'agent' : 'changed', proposal };
}

/** The items still left to a person: nobody said who, the agent was not sure, or its proposal no longer holds. */
export function reviewLeft(plan: HandoverPlan, r: HandoverReview | null, c: AcceptChoices, hand: ReviewByHand): { changes: PlanChange[]; same: PlanSame[] } {
    const of = planProposals(plan, r);
    const open = (key: string): boolean => {
        const p = of.get(key);
        return !!p && !hand.has(key) && (!p.valid || p.choice === 'later');
    };
    return { changes: plan.changes.filter(x => open(x.key)), same: plan.same.filter(x => !c.same.has(x.key) || open(x.key)) };
}

/** The items to be looked at once more: those whose proposal no longer holds or that got no answer, and (`rest`) those not reached. */
export function reviewAgainKeys(plan: HandoverPlan, r: HandoverReview | null, hand: ReviewByHand, rest = false): string[] {
    const of = planProposals(plan, r);
    return reviewItems(plan).filter(i => !hand.has(i.key) && (of.has(i.key) ? !of.get(i.key)!.valid : rest || r?.why[i.key] === 'noAnswer')).map(i => i.key);
}

/** The items of this plan the agent said nothing of, once it is over. */
export function reviewUnseen(plan: HandoverPlan, r: HandoverReview | null): string[] {
    const of = planProposals(plan, r);
    return !r || reviewRuns(r) ? [] : reviewItems(plan).filter(i => r.skipped.includes(i.key) && !of.has(i.key)).map(i => i.key);
}

/** The look ended and the agent answered nothing: not a review done. */
export const reviewEmpty = (r: { state: string; done: number; total: number }): boolean => r.state === 'done' && r.total > 0 && r.done === 0;

/** The look ended because the research changed under it: the plan is read again. */
export const reviewMoved = (r: HandoverReview | null): boolean => r?.state === 'failed' && (r.refusal?.code === 'result.moved' || !!r.refusal?.params.moved);

/** The new details by what the agent read on their scans. */
export function scanFindings(items: readonly PlanNew[], proposals: ReadonlyMap<string, HandoverProposal>): { bad: PlanNew[]; good: PlanNew[] } {
    const of = (n: PlanNew): HandoverProposal | undefined => { const p = proposals.get(n.key); return p?.valid ? p : undefined; };
    return {
        bad: items.filter(n => { const p = of(n); return !!p && (p.choice === 'skip' || p.match === false); }),
        good: items.filter(n => { const p = of(n); return p?.choice === 'take' && p.match === true; }),
    };
}

/** How many decisions follow the agent and how many a person made otherwise (a conflict decides nothing here). */
export function reviewTally(plan: HandoverPlan, r: HandoverReview | null, c: AcceptChoices, hand: ReviewByHand): { agent: number; human: number } {
    const out = { agent: 0, human: 0 };
    const conflicts = new Set(plan.conflicts.map(x => x.key));
    for (const [key, p] of planProposals(plan, r)) {
        if (conflicts.has(key) || !p.valid || p.choice === 'later') continue;
        const s = itemReview(plan, r, c, hand, key).state;
        if (s === 'agent') out.agent++;
        else if (s === 'changed') out.human++;
    }
    return out;
}

/** Whether the research is told a review stands behind the choices: only when it gave some that hold. */
export function reviewUsed(plan: HandoverPlan, r: HandoverReview | null): boolean {
    return [...planProposals(plan, r).values()].some(p => p.valid);
}

// ==================== WORDS ====================

const words = (lang: Language) => getStringsForLang(lang).live.handover;
const cut = (t: { text: string; cut: boolean } | { text: string; cut?: boolean }): string => (t.cut ? `${t.text}…` : t.text);

/** "Reason: … · Register of Lhotka, p. 41". */
export function reviewReasonText(p: HandoverProposal, lang: Language): string {
    return words(lang).reviewReason(cut(p.reason), p.source ? sourceText(p.source) : '');
}

/** What the agent chose, in words: "not taking it over". */
export function agentChoiceText(p: HandoverProposal, lang: Language): string {
    const L = words(lang);
    return L.reviewHumanChanged(L.reviewChoices[p.choice], cut(p.reason));
}

export function reviewConflictText(c: PlanConflict, p: HandoverProposal, lang: Language): string {
    const L = words(lang);
    const value = p.choice === 'now' ? c.now : p.choice === 'proposed' ? c.proposed : undefined;
    return value ? L.reviewConflict(cut(value)) : L.reviewConflictUnsure;
}

/** Why a proposal no longer holds: what changed and what the research says now. */
export function reviewInvalidText(plan: HandoverPlan, p: HandoverProposal, lang: Language): string {
    const L = words(lang);
    if (p.why === 'file') return L.reviewInvalidFile;
    const c = plan.changes.find(x => x.key === p.key) ?? plan.conflicts.find(x => x.key === p.key);
    if (c) return L.reviewInvalid(planFieldWord(c.field, lang), c.now ? cut(c.now) : '');
    const s = plan.same.find(x => x.key === p.key);
    const n = plan.new.find(x => x.key === p.key);
    return L.reviewInvalid(s ? s.tree.name : n ? planItemTitle(n, lang) : '', '');
}

/** The first line of the overview once the agent looked at it: how much of it, and what is left to a person. */
export function reviewLead(plan: HandoverPlan, r: HandoverReview, c: AcceptChoices, hand: ReviewByHand, lang: Language): string {
    const L = words(lang);
    const of = [...planProposals(plan, r).values()];
    const left = reviewLeft(plan, r, c, hand);
    const n = left.changes.length + left.same.length;
    const bad = of.filter(p => !p.valid && !hand.has(p.key)).length;
    return [
        of.length ? L.reviewedLead(of.length) : L.reviewedNone, bad ? L.reviewInvalidLead(bad) : '',
        n ? L.reviewLeft(left.same.length, left.changes.length) : L.allDecided,
    ].filter(Boolean).join(' ');
}

