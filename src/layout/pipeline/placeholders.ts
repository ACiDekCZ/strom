/**
 * "?" stand-ins in the diagram (T11).
 *
 * A family of one known parent keeps a "?" stand-in for the other parent in
 * the data (see single-parent.ts). The diagram does not draw an empty "?"
 * card: the children are led from the bottom of the known parent's card.
 * The data stays as it is — the stand-in is still filled in by "Add parent".
 *
 * Only a pure stand-in (no name, no data, no parents) in exactly one family,
 * with children, is left out; one with anything of its own, a childless
 * "?" marriage and the focus person itself keep their card.
 *
 * - Several "?" families of one parent are drawn as one: one line from the
 *   parent's card to all those children (foldPlaceholderFamilies).
 * - A parent with no real partner becomes a single parent: the stand-in
 *   leaves the selection and the children hang below the parent's card
 *   (hidePlaceholders, removed from the selection).
 * - A parent with a real partner too keeps the stand-in's slot beside it,
 *   so the children keep their room; the card is not emitted and the line
 *   starts at the parent's card bottom (hidePlaceholders, the returned ids;
 *   step 7 reroutes, step 8 drops the position).
 *
 * View mode (spec 153 §2, A2): no "?" card at all. Every stand-in without
 * parents in one family with a real partner is left out the same way, a
 * childless "?" marriage and one with data of its own too (a childless one
 * leaves the selection with its family); a remaining "?" person nobody
 * below hangs from leaves the selection as well. The focus keeps its card,
 * and so does a "?" a selected child hangs from (an unknown generation
 * between known people), so no line loses its end.
 */

import { StromData, PersonId, PartnershipId, Person, Partnership } from '../../types.js';
import { isPurePlaceholder } from '../../single-parent.js';
import { GraphSelection } from './types.js';

/** The known parent a hideable stand-in stands beside, or null. */
function standInPartner(data: StromData, id: PersonId, focusPersonId: PersonId, browse = false): { parentId: PersonId; unionId: PartnershipId } | null {
    if (id === focusPersonId) return null;
    const p = data.persons[id];
    if (browse ? !p?.isPlaceholder || p.parentIds.length > 0 : !isPurePlaceholder(data, id)) return null;
    if (p.partnerships.length !== 1) return null;
    const u = data.partnerships[p.partnerships[0]];
    // A childless "?" marriage says the person was married: it stays drawn (not in view mode).
    if (!u || (!browse && u.childIds.length === 0)) return null;
    const parentId = u.person1Id === id ? u.person2Id : u.person1Id;
    const parent = data.persons[parentId];
    if (!parent || parent.isPlaceholder || parentId === id) return null;
    return { parentId, unionId: u.id };
}

/**
 * Whether the diagram leaves this person's card out as an empty "?"
 * stand-in (unless it is the focus): not a hidden partner to point to.
 */
export function isDiagramStandIn(data: StromData, id: PersonId): boolean {
    return standInPartner(data, id, '' as PersonId) !== null;
}

/**
 * A view of the data where each parent has at most one hideable "?" family:
 * the children of the others join the first one (by family id). The input
 * is never changed; unchanged data comes back as the same object.
 */
export function foldPlaceholderFamilies(data: StromData, focusPersonId: PersonId, browse = false): StromData {
    const byParent = new Map<PersonId, { standInId: PersonId; unionId: PartnershipId }[]>();
    for (const id of Object.keys(data.persons) as PersonId[]) {
        const s = standInPartner(data, id, focusPersonId, browse);
        if (!s) continue;
        const list = byParent.get(s.parentId) ?? [];
        list.push({ standInId: id, unionId: s.unionId });
        byParent.set(s.parentId, list);
    }
    const groups = [...byParent].filter(([, list]) => list.length > 1);
    if (groups.length === 0) return data;

    const persons: Record<string, Person> = { ...data.persons };
    const partnerships: Record<string, Partnership> = { ...data.partnerships };
    for (const [parentId, list] of groups) {
        list.sort((a, b) => a.unionId.localeCompare(b.unionId));
        const [keep, ...fold] = list;
        const foldIds = new Set<string>(fold.map(f => f.standInId));
        const foldUnions = new Set<string>(fold.map(f => f.unionId));
        const kept = partnerships[keep.unionId];
        const childIds = [...kept.childIds];
        for (const f of fold) {
            for (const cid of partnerships[f.unionId].childIds) if (!childIds.includes(cid)) childIds.push(cid);
            delete partnerships[f.unionId];
            delete persons[f.standInId];
        }
        partnerships[keep.unionId] = { ...kept, childIds };
        persons[keep.standInId] = { ...persons[keep.standInId], childIds: [...childIds] };
        const parent = persons[parentId];
        persons[parentId] = { ...parent, partnerships: parent.partnerships.filter(u => !foldUnions.has(u)) };
        for (const cid of childIds) {
            const child = persons[cid];
            if (!child || !child.parentIds.some(p => foldIds.has(p))) continue;
            const parentIds = child.parentIds.map(p => foldIds.has(p) ? keep.standInId : p)
                .filter((p, i, a) => a.indexOf(p) === i);
            persons[cid] = { ...child, parentIds };
        }
    }
    return { ...data, persons: persons as StromData['persons'], partnerships: partnerships as StromData['partnerships'] };
}

/**
 * Leave the hideable stand-ins out of the selected subgraph. A stand-in
 * whose parent has no family with a real partner leaves the selection (with
 * its family) — the parent becomes a single parent. One whose parent has a
 * real partner too stays as a slot of the chain and is returned: its card
 * is not emitted and its children's line starts at the parent's card.
 */
export function hidePlaceholders(data: StromData, selection: GraphSelection, focusPersonId: PersonId, browse = false): Set<PersonId> {
    const standIns = new Map<PersonId, { parentId: PersonId; unionId: PartnershipId }>();
    for (const id of selection.persons) {
        const s = standInPartner(data, id, focusPersonId, browse);
        if (s && selection.persons.has(s.parentId) && selection.partnerships.has(s.unionId)) standIns.set(id, s);
    }
    const slots = new Set<PersonId>();
    for (const [id, { parentId, unionId }] of standIns) {
        // Read from the data, not the view: a single parent only when every
        // family of the parent is a "?" one. A family with a real partner,
        // even one out of view, keeps the stand-in's slot (its children are
        // not the single parent's).
        const parent = data.persons[parentId];
        const otherFamily = parent.partnerships.some(uid => {
            if (uid === unionId) return false;
            const u = data.partnerships[uid];
            if (!u) return false;
            const other = u.person1Id === parentId ? u.person2Id : u.person1Id;
            return !standInPartner(data, other, focusPersonId, browse);
        });
        // A childless "?" marriage (view mode) needs no room: it leaves the selection.
        const childless = (data.partnerships[unionId]?.childIds.length ?? 0) === 0;
        if (otherFamily && !childless) {
            slots.add(id);
        } else {
            selection.persons.delete(id);
            selection.partnerships.delete(unionId);
        }
    }
    if (browse) dropLeafPlaceholders(data, selection, focusPersonId, slots);
    return slots;
}

/**
 * View mode: the "?" persons still selected that no selected child hangs
 * from leave the selection with their partnerships (repeated, as a removed
 * "?" child can leave its "?" parent a leaf).
 */
function dropLeafPlaceholders(data: StromData, selection: GraphSelection, focusPersonId: PersonId, slots: ReadonlySet<PersonId>): void {
    for (;;) {
        const drop = new Set<PersonId>();
        for (const id of selection.persons) {
            const p = data.persons[id];
            if (!p?.isPlaceholder || id === focusPersonId || slots.has(id)) continue;
            if (p.childIds.some(c => selection.persons.has(c) && !drop.has(c))) continue;
            drop.add(id);
        }
        if (drop.size === 0) return;
        for (const id of drop) selection.persons.delete(id);
        for (const uid of [...selection.partnerships]) {
            const u = data.partnerships[uid];
            if (!u || !selection.persons.has(u.person1Id) || !selection.persons.has(u.person2Id)) selection.partnerships.delete(uid);
        }
        for (const set of [selection.depthLimitPersons, selection.ancestorLimitPersons]) {
            if (set) for (const id of drop) set.delete(id);
        }
    }
}
