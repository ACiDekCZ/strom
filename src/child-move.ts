/**
 * A child's move after a hypothesis decided (spec 194 U4 §5, K5.1), what the computer and a device share: a waiting
 * item's move and what a refused move says. No tree here (a device's Research screen opens without it).
 */

import { strings } from './strings.js';
import type { DecideLinkMove, HypothesisMoveResult } from './research-decide.js';
import type { LiveWaiting } from './research-link.js';

/** A child's move: offered after a decision (`move`), or done by an agent's decision (`moved`). */
export interface ChildMove extends DecideLinkMove {
    kind: 'move' | 'moved';
    hypothesis: string;
    variant: string;
    person: string;
}

/** A waiting item's move (`move` or `moved` with its fields), or null. */
export function childMoveOfWaiting(w: LiveWaiting): ChildMove | null {
    if ((w.kind !== 'move' && w.kind !== 'moved') || !w.move || !w.person) return null;
    return { kind: w.kind, person: w.person, ...w.move };
}

/** What a refused move says (by its code); `again`: the offer stays (the research's state re-read for it). */
export function childMoveRefusedText(m: Pick<ChildMove, 'kind' | 'hypothesis'>, r: Exclude<HypothesisMoveResult, { ok: true }>): { text: string; again: boolean } | null {
    const c = strings.research.childMove;
    const k = strings.conflict;
    const undo = m.kind === 'moved';
    const said = (why: string): string => undo ? c.notUndone(why) : c.refused(why);
    switch (r.code) {
        case 'move.none': return null;
        case 'move.changed': return undo ? { text: said(c.elsewhere), again: false } : { text: `${said(k.refused['parents.moved'])} ${c.changed}`, again: true };
        case 'move.refused': {
            const why = r.reasonCode ? k.refused[r.reasonCode as keyof typeof k.refused] : undefined;
            return { text: said(why ?? (r.reason || k.refusedPlain)), again: false };
        }
        case 'hypothesis.decided': return { text: undo ? c.reopenedUndo(m.hypothesis) : c.reopened(m.hypothesis), again: false };
        case 'busy': case 'locked': return { text: k.decideBusy, again: true };
        default: return { text: r.reason && r.code !== 'network' && r.code !== 'unknown' ? said(r.reason) : k.errNet, again: true };
    }
}
