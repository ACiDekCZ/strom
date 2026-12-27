/**
 * The words of what a result of a task handed over left to a person (spec 201 §7): the same on the computer and on the phone's
 * Research screen, which opens before the tree and so loads no module that reaches it.
 */
import { strings } from '../strings.js';
import type { HandoverAsk, HandoverPerson } from '../task-handover.js';

const L = (): typeof strings.live.handover => strings.live.handover;

export const nameOf = (p: HandoverPerson): string => p.name || '?';

/** Its heading: the question, or what is left of a result. */
export function handoverAskTitle(a: HandoverAsk): string {
    return a.kind === 'same' ? L().sameQuestion(nameOf(a.person), nameOf(a.other)) : L().leftLine(a.items, a.from.name);
}

/** The line under it: from whom, and that the person was added as a new one. */
export const handoverAskLine = (a: HandoverAsk): string => (a.kind === 'same' ? L().sameAdded(a.from.name, a.from.kind === 'computer') : '');

export const handoverAskKind = (a: HandoverAsk): string => (a.kind === 'same' ? L().sameKind : L().leftKind);

/** The people it names, for its search. */
export const handoverAskNames = (a: HandoverAsk): string[] => [...(a.kind === 'same' ? [a.person.name, a.other.name] : []), a.from.name].filter(Boolean);
