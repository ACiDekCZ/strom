/**
 * What a hand did here at an item of Awaiting action, kept after its toast is gone: "Answered 14:02 · the task is
 * back in the queue" in the item's detail while it still waits (Sent), else in place of its row on top of the
 * section (answered, back to the agent, its images added: the item left). One line per item, the last one; kept
 * per research until the overview closes (as what a run decided at once, spec 174 U4 §6).
 *
 * Pure: the notes and their text. The UI part draws them (research-overview-ui) and notes them where the bridge
 * took a write (research-waiting-write-ui).
 */

/** The hand's action whose result is said. */
export type WaitingDoneKind = 'answered' | 'retried' | 'images' | 'sent';

export interface WaitingDone {
    /** The item's id ("T0412"). */
    id: string;
    kind: WaitingDoneKind;
    /** When the research took it (ms). */
    at: number;
    /** What the item was (its row's text), for the line in place of its row. */
    what: string;
}

/** Notes kept per research (lowercase id); the most recent last. */
const notes = new Map<string, WaitingDone[]>();

/** At most this many per research: the oldest go first. */
export const WAITING_DONE_MAX = 20;

/** A hand's action taken by the research: its note replaces the item's earlier one. */
export function noteWaitingDone(researchId: string, done: WaitingDone): void {
    const key = researchId.toLowerCase();
    const list = (notes.get(key) ?? []).filter(d => d.id !== done.id);
    list.push(done);
    notes.set(key, list.slice(-WAITING_DONE_MAX));
}

/** The item's note (undone meanwhile, a Sent taken back: none). */
export function forgetWaitingDone(researchId: string, id: string): void {
    const key = researchId.toLowerCase();
    const list = notes.get(key);
    if (!list) return;
    const rest = list.filter(d => d.id !== id);
    if (rest.length > 0) notes.set(key, rest);
    else notes.delete(key);
}

/** The research's notes, the oldest first. */
export function waitingDoneOf(researchId: string): readonly WaitingDone[] {
    return notes.get(researchId.toLowerCase()) ?? [];
}

/** The item's note while it still waits (shown in its detail), or null. */
export function waitingDoneFor(researchId: string, id: string): WaitingDone | null {
    return waitingDoneOf(researchId).find(d => d.id === id) ?? null;
}

/**
 * The notes of items no longer in Awaiting action (`waiting`: the ids it holds now), the most recent first: each
 * stands in place of its row. A Sent item always stays in the list, so its note is never one of these.
 */
export function waitingDoneGone(researchId: string, waiting: ReadonlySet<string>): WaitingDone[] {
    return waitingDoneOf(researchId).filter(d => d.kind !== 'sent' && !waiting.has(d.id)).reverse();
}

/** The overview closed (or every research forgotten): nothing kept. */
export function clearWaitingDone(): void {
    notes.clear();
}

/** The words of the lines, by kind (`time`: "14:02", or the day and time when not today). */
export type WaitingDoneWords = Record<WaitingDoneKind, (time: string) => string>;

/** The line of a note: "Answered 14:02 · the task is back in the queue". */
export function waitingDoneText(done: WaitingDone, words: WaitingDoneWords, clock: (ts: number) => string): string {
    return words[done.kind](clock(done.at));
}
