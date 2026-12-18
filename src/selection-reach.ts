/**
 * The people who connect a selection to the focus (spec 189 K1.13 §1.2).
 * Pure: no DOM, no app state.
 *
 * A selection of people (a list, a family line, the ancestors of someone…)
 * is often only partly drawn: the view draws the focus's own relatives to
 * its depths, and a great-uncle of the list is not among them. To lay the
 * tree out from everyone in the selection ("K not shown ›", "Hide others"),
 * each member is joined to the focus by a shortest path over parents,
 * children and partners:
 *
 * - The cost of a path is (steps, steps over a partner), compared in that
 *   order: of two paths as long, the one through blood relatives wins; on a
 *   full tie the parent before the child, then the order of the data
 *   (parentIds, then the children of the person's partnerships, then the
 *   partners).
 * - Inside the drawn view any step is free to take. A step out of it must be
 *   one the layout can show in place, as the cards' tabs do: down to a child
 *   of a partnership (PipelineInput.expandChildrenOf of the person the step
 *   leaves), to a partner of a partnership with children (the same), or up
 *   to the parents of an ancestor of the focus at the edge of the depth, and
 *   on up from those (PipelineInput.extraDepthFor). Nothing goes up from a
 *   person brought in by a step down.
 * - A child brought in by a step down comes with its partners, also those of
 *   a marriage without children (the layout brings them with the shown
 *   child: every partner in the expanded display, `allPartners`; in the
 *   standard one only a child's single marriage is sure to come): a step to
 *   such a partner needs nothing more shown.
 * - `connectors`: the people on the paths who are not members themselves
 *   (drawn or not; never the focus). `expandChildrenOf` and `extraDepthFor`:
 *   the people the paths leave the view from, in the order reached.
 *   `loose`: members no such path reaches; the layout puts them in groups of
 *   their own (src/layout/pipeline/person-filter.ts).
 * - A selection the view draws whole (K = 0, §1.5) needs no path: the empty
 *   reach, so "Hide others" lays it out as it always did.
 */

import type { PersonId, StromData } from './types.js';

export interface SelectionReach {
    /** On the paths, not members (the focus never). */
    connectors: PersonId[];
    /** People a path leaves the view from downwards (to a child or a partner not drawn). */
    expandChildrenOf: PersonId[];
    /** People a path leaves the view from upwards (to parents beyond the depth). */
    extraDepthFor: PersonId[];
    /** Members without such a path. */
    loose: PersonId[];
    /** The people not drawn now that laying the selection out brings: members (loose ones too) and connectors. */
    added: PersonId[];
    /** Of `added`, the connectors. */
    addedConnectors: PersonId[];
}

/**
 * How a person was reached: inside the drawn view, by a step down (or to a
 * partner) out of it, by a step up, or as the partner of a child a step down
 * brought (it comes with the child, nothing more shown).
 */
type Mode = 'drawn' | 'down' | 'up' | 'with';

interface Visit {
    steps: number;
    partnerSteps: number;
    prev: PersonId | null;
    mode: Mode;
    /** Discovery order (ties keep the first). */
    seq: number;
}

/** No path to lay out (nobody to add): the empty reach. */
export const NO_REACH: SelectionReach = Object.freeze({
    connectors: [], expandChildrenOf: [], extraDepthFor: [], loose: [], added: [], addedConnectors: [],
}) as SelectionReach;

/** The focus and its ancestors (every parent line, as data has them). */
function lineOf(data: StromData, focusId: PersonId): Set<PersonId> {
    const line = new Set<PersonId>([focusId]);
    const stack = [focusId];
    while (stack.length > 0) {
        const id = stack.pop()!;
        for (const p of data.persons[id]?.parentIds ?? []) {
            if (!data.persons[p] || line.has(p)) continue;
            line.add(p);
            stack.push(p);
        }
    }
    return line;
}

/** A person who counts: in the tree and not an empty "?" stand-in. */
function real(data: StromData, id: PersonId): boolean {
    const p = data.persons[id];
    return !!p && !p.isPlaceholder;
}

/**
 * Paths from `focusId` to every member of `members` (see the module
 * comment). `drawn`: the people the view draws without "Hide others".
 */
export function selectionReach(
    data: StromData,
    members: Iterable<PersonId>,
    focusId: PersonId | null,
    drawn: ReadonlySet<PersonId>,
    opts: { allPartners?: boolean } = {},
): SelectionReach {
    const allPartners = opts.allPartners ?? true;
    const memberSet = new Set<PersonId>();
    for (const id of members) if (real(data, id)) memberSet.add(id);
    if (memberSet.size === 0) return NO_REACH;
    // Everyone drawn (K = 0, K1.13 §1.5): nothing to lay out, "Hide others" keeps the layout it had (no connecting people)
    if ([...memberSet].every(id => drawn.has(id))) return NO_REACH;
    if (!focusId || !data.persons[focusId]) {
        const loose = [...memberSet].filter(id => !drawn.has(id));
        return { ...NO_REACH, loose, added: loose };
    }

    const line = lineOf(data, focusId);
    /** An ancestor of the focus (or the focus) drawn with none of its parents drawn: the edge of the depth. */
    const atEdge = (id: PersonId): boolean => line.has(id)
        && (data.persons[id]?.parentIds ?? []).every(p => !drawn.has(p));

    const visits = new Map<PersonId, Visit>();
    let seq = 0;
    visits.set(focusId, { steps: 0, partnerSteps: 0, prev: null, mode: drawn.has(focusId) ? 'drawn' : 'down', seq: seq++ });
    let level: PersonId[] = [focusId];
    const better = (a: { partnerSteps: number; seq: number }, b: { partnerSteps: number; seq: number }): boolean =>
        a.partnerSteps < b.partnerSteps;

    while (level.length > 0) {
        // The level's people in cost order: fewer partner steps first, then as discovered
        level.sort((a, b) => {
            const x = visits.get(a)!, y = visits.get(b)!;
            return x.partnerSteps - y.partnerSteps || x.seq - y.seq;
        });
        const next = new Set<PersonId>();
        const steps = visits.get(level[0])!.steps + 1;
        for (const id of level) {
            const from = visits.get(id)!;
            const person = data.persons[id];
            if (!person) continue;
            const offer = (to: PersonId, partner: boolean, mode: Mode): void => {
                if (!real(data, to)) return;
                const old = visits.get(to);
                const cand: Visit = { steps, partnerSteps: from.partnerSteps + (partner ? 1 : 0), prev: id, mode, seq: seq++ };
                if (!old) {
                    visits.set(to, cand);
                    next.add(to);
                } else if (next.has(to) && better(cand, old)) {
                    visits.set(to, { ...cand, seq: old.seq });
                }
            };
            const inView = from.mode === 'drawn';
            // A child a step down brought (not a partner it brought): its partners come with it
            const broughtChild = from.mode === 'down' && !!from.prev && person.parentIds.includes(from.prev);
            // Up: inside the view, or to the parents of an ancestor at the edge (and on up from those)
            for (const p of person.parentIds) {
                if (drawn.has(p) && inView) offer(p, false, 'drawn');
                else if (!drawn.has(p) && ((inView && atEdge(id)) || from.mode === 'up')) offer(p, false, 'up');
            }
            // Down: the children of the person's partnerships (as the children tab shows them)
            for (const uid of person.partnerships) {
                for (const c of data.partnerships[uid]?.childIds ?? []) {
                    if (drawn.has(c) && inView) offer(c, false, 'drawn');
                    else if (!drawn.has(c)) offer(c, false, 'down');
                }
            }
            // Partners: in the view, of a partnership with children (it comes with them), or of a child brought (with it)
            for (const uid of person.partnerships) {
                const u = data.partnerships[uid];
                if (!u) continue;
                const other = u.person1Id === id ? u.person2Id : u.person1Id;
                if (other === id) continue;
                if (drawn.has(other) && inView) offer(other, true, 'drawn');
                else if (!drawn.has(other) && u.childIds.length > 0) offer(other, true, 'down');
                else if (!drawn.has(other) && broughtChild && (allPartners || person.partnerships.length === 1)) offer(other, true, 'with');
            }
        }
        level = [...next];
    }

    const connectors = new Set<PersonId>();
    const expand = new Set<PersonId>();
    const extra = new Set<PersonId>();
    const added = new Set<PersonId>();
    const loose: PersonId[] = [];
    const onPath = new Set<PersonId>();
    // Members in the order reached (cost, then discovery), so the lists keep a stable order
    const reached = [...memberSet].filter(id => visits.has(id)).sort((a, b) => {
        const x = visits.get(a)!, y = visits.get(b)!;
        return x.steps - y.steps || x.partnerSteps - y.partnerSteps || x.seq - y.seq;
    });
    for (const id of memberSet) if (!visits.has(id)) loose.push(id);
    for (const target of reached) {
        const path: PersonId[] = [];
        for (let at: PersonId | null = target; at !== null && !onPath.has(at); at = visits.get(at)!.prev) path.push(at);
        // From the focus outwards (the steps nearest the view first)
        for (const id of path.reverse()) {
            onPath.add(id);
            const v = visits.get(id)!;
            if (id !== focusId && !memberSet.has(id)) connectors.add(id);
            if (!drawn.has(id)) added.add(id);
            if (v.prev === null || v.mode === 'drawn' || v.mode === 'with') continue;
            if (v.mode === 'up') extra.add(v.prev);
            else expand.add(v.prev);
        }
    }
    for (const id of loose) if (!drawn.has(id)) added.add(id);
    const addedList = [...added];
    return {
        connectors: [...connectors],
        expandChildrenOf: [...expand],
        extraDepthFor: [...extra],
        loose,
        added: addedList,
        addedConnectors: addedList.filter(id => connectors.has(id)),
    };
}

/** Whether a reach changes the view (someone to add, or a path to show). */
export function reachAddsAnyone(reach: SelectionReach): boolean {
    return reach.added.length > 0;
}

/** Two reaches lay the tree out alike (the same people in the same lists). */
export function sameReach(a: SelectionReach | null, b: SelectionReach | null): boolean {
    if (a === b) return true;
    if (!a || !b) return false;
    const same = (x: readonly PersonId[], y: readonly PersonId[]): boolean => x.length === y.length && x.every((id, i) => id === y[i]);
    return same(a.connectors, b.connectors) && same(a.expandChildrenOf, b.expandChildrenOf)
        && same(a.extraDepthFor, b.extraDepthFor) && same(a.loose, b.loose);
}
