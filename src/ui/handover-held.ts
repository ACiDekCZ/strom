/**
 * Results being accepted whose window was closed while the agent looks at them (spec 201 A4, §5): what their row says, in the
 * research overview and on the phone's Research screen. On its own: that screen opens before the tree, so it loads no module
 * that reaches it.
 */
import { reviewCount, reviewRuns } from '../task-handover-review.js';
import { strings } from '../strings.js';
import type { Accept } from './handover-accept-ui.js';

/** The overviews closed while the agent looks at them (or when it has), with what was chosen in them. */
export const held = new Map<string, Accept>();
/** By its tree: a device's screen without a session knows no more of the research. */
export const keyOf = (o: { where: { treeId: string }; sha: string }): string => `${o.where.treeId} ${o.sha}`;

export const isHeld = (o: Accept): boolean => held.get(keyOf(o)) === o;
export const dropHeld = (o: Accept): boolean => isHeld(o) && held.delete(keyOf(o));

export function takeHeldAccept(where: { treeId: string }, sha: string): Accept | null {
    const k = keyOf({ where, sha });
    const o = held.get(k) ?? null;
    held.delete(k);
    return o;
}

/** A result looked at with its window closed: what its row says, on the overview and on the phone's Research screen. */
export interface HeldReview { o: Accept; text: string; runs: boolean; stopping: boolean }
export function heldReviewOf(of: (o: Accept) => boolean, tasks: readonly string[]): HeldReview | null {
    const o = [...held.values()].find(x => of(x) && x.plan?.tasks.some(y => tasks.includes(y.id)));
    const r = o?.rev.review;
    if (!o || (!r && !o.rev.busy && !o.auto)) return null;
    const t = strings.live.handover;
    const n = o.plan!.result.n || 1;
    const runs = o.auto ? o.auto.state === 'run' : !r || reviewRuns(r);
    const text = runs ? (o.rev.lost ? (o.auto ? t.autoLost : t.reviewLost) : t.reviewRunningRow(n, r?.done ?? 0, r?.total || reviewCount(o.plan!))) : !r || r.state === 'failed' ? t.reviewFailedRow(n) : r.state === 'done' ? t.reviewDoneRow(n) : t.reviewStopped(r.done, r.total);
    return { o, text, runs, stopping: o.rev.busy === 'stop' };
}
export const heldReviewHere = (treeId: string, tasks: readonly string[]): HeldReview | null => heldReviewOf(o => o.where.treeId === treeId, tasks);

