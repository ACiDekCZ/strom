/**
 * A conflict of an edit in words: its values and its two choices, the same in the overview, the panel, the person's
 * card and on a phone. Pure, without the tree: the phone's Research screen opens before the tree is on the device.
 */

import { strings } from './strings.js';
import type { LiveWaiting, ResearchConflictTake } from './research-link.js';

/**
 * A value of a side said in words: an empty one (deleted on its side, 2 VAL
 * with no text) as "(empty)", never as nothing.
 */
export function conflictValueSaid(text: string): string {
    return text || strings.conflict.empty;
}

/** The two choices of a conflict in its words: a value, a person, something deleted here, an older window's value. */
export function conflictChoices(w: Pick<LiveWaiting, 'conflict'>): Array<{ take: ResearchConflictTake; label: string }> {
    const k = strings.conflict;
    const c = w.conflict;
    if (c?.gone) return [{ take: 'user', label: k.goneRemove }, { take: 'research', label: k.goneKeep }];
    if (c?.older) return [{ take: 'user', label: k.olderTake }, { take: 'research', label: k.olderKeep }];
    if (c && c.fact.trim().toUpperCase() === 'PERSON') {
        const remove = conflictRemoves(w);
        if (remove) return [{ take: remove === 'user' ? 'research' : 'user', label: k.keepPerson }, { take: remove, label: k.deletePerson }];
    }
    return [{ take: 'user', label: k.decideKeep }, { take: 'research', label: k.decideTake }];
}

/** "The agent proposes: 12 March 1911. Reason: …" of a conflict that came with a result (spec 201 §2.10); '' none. */
export function conflictProposalText(w: Pick<LiveWaiting, 'conflict'>): string {
    const p = w.conflict?.proposal;
    if (!p) return '';
    const t = strings.live.handover;
    const reason = t.reviewReason(p.reason, '');
    if (p.take === 'later') return `${t.reviewUnsure} ${reason}`;
    const value = w.conflict?.values?.[p.take] || conflictChoices(w).find(x => x.take === p.take)?.label || '';
    return `${t.conflictProposed(value)} ${reason}`;
}

/** The side that deletes the person (null: no such conflict). */
export function conflictRemoves(w: Pick<LiveWaiting, 'conflict'>): ResearchConflictTake | null {
    const c = w.conflict;
    if (!c || c.gone || c.fact.trim().toUpperCase() !== 'PERSON' || !c.sides) return null;
    return c.sides.user === c.sides.research ? null : c.sides.user === 'remove' ? 'user' : 'research';
}
