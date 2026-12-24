/**
 * Who is in a frame on a photo (spec 188 §3), without the DOM: the suggested
 * people in their order, a frame given its person or house (a proposal
 * becomes a confirmed frame), Move the frame here, and the tree's write —
 * the frame and, when the person is not at the photo yet, today's link, as
 * one undo step.
 */

import { DataManager, MutationToast } from './data.js';
import { PersonId, PhotoRegion } from './types.js';
import { applyRegionEdit, regionEditBetween } from './photo-regions.js';
import { mediaAt } from './media.js';

/** Suggested rows at most (§3.1). */
export const PICK_SUGGESTED_MAX = 6;
export type PickTag = 'noFrame' | 'hasFrame' | 'batch' | 'openedFor' | 'maybe' | 'houseOfPeople';

/** Why a person is suggested, in the order of the list (§3.1, §4: "Perhaps" first). */
export interface PickSuggestInput {
    /** The agent's "Perhaps" of the frame (a proposal assigned, §4). */
    maybe?: PersonId | null;
    /** The people of the photo without a frame. */
    withoutFrame: readonly PersonId[];
    /** The person the materials were opened for. */
    openedFor?: PersonId | null;
    /** The people of the other files of the same batch. */
    batch: readonly PersonId[];
    /** People who have a frame on the photo (another than this one): not suggested, except "Perhaps". */
    framed: ReadonlySet<PersonId>;
    /** The frame's own person now (not suggested). */
    current?: PersonId | null;
}

/** The suggested people with their tags: Perhaps, without a frame, opened for, same batch — each once, at most PICK_SUGGESTED_MAX. */
export function regionPickSuggestions(input: PickSuggestInput): Array<{ id: PersonId; tag: PickTag }> {
    const out: Array<{ id: PersonId; tag: PickTag }> = [];
    const seen = new Set<PersonId>();
    const add = (id: PersonId | null | undefined, tag: PickTag, framedOk = false) => {
        if (!id || seen.has(id) || id === input.current || (!framedOk && input.framed.has(id))) return;
        seen.add(id);
        out.push({ id, tag });
    };
    add(input.maybe, 'maybe', true);
    input.withoutFrame.forEach(id => add(id, 'noFrame'));
    add(input.openedFor, 'openedFor');
    input.batch.forEach(id => add(id, 'batch'));
    return out.slice(0, PICK_SUGGESTED_MAX);
}

/** The frames after a frame gets a person or a house (or none: unknown); a proposal becomes a confirmed frame. */
export function regionWithWho(r: PhotoRegion, who: { personId: PersonId } | { houseId: string; ref?: string } | { unknown: 'person' | 'house' }): PhotoRegion {
    const { personId: _p, houseId: _h, suggestPersonId: _sp, suggestHouseId: _sh, confidence: _c, ref: _r, stale: _s, ...rest } = r;
    const base: PhotoRegion = { ...rest, state: 'confirmed' };
    if ('personId' in who) return { ...base, kind: 'person', personId: who.personId };
    if ('houseId' in who) return { ...base, kind: 'house', houseId: who.houseId, ...(who.ref ? { ref: who.ref } : {}) };
    return { ...base, kind: who.unknown };
}

/** The list after the person's frame `old` is given up for `r` (Move the frame here). */
export function regionMoveHere(list: readonly PhotoRegion[], r: PhotoRegion, oldId: string, personId: PersonId): PhotoRegion[] {
    const next = regionWithWho(r, { personId });
    const out = list.filter(x => x.id !== oldId).map(x => x.id === r.id ? next : x);
    return out.some(x => x.id === r.id) ? out : [...out, next];
}

/**
 * A frame's person or house written to the tree's file (§3.2): the frames
 * (the action applied on the stored list) and, when `personId` is not at the
 * photo yet, the photo linked to them (addMediaPlace) — one undo step, its
 * toast `toast` only then. Deleting a frame or changing its person takes no
 * place away. `linked`: the photo was linked.
 */
export function pickOnTreeFile(attachmentId: string, before: readonly PhotoRegion[], after: readonly PhotoRegion[],
    personId: PersonId | null, toast?: MutationToast): { written: boolean; linked: boolean } {
    const att = DataManager.getMedia(attachmentId);
    const link = !!att && !!personId && !!DataManager.getPerson(personId) && !mediaAt(att, { personId });
    return peopleOnTreeFile(attachmentId, before, after, personId ? [personId] : [], link ? toast : undefined);
}

/** The same for several people of one photo named together (spec 199 §7): their frames and links, one undo step. */
export function peopleOnTreeFile(attachmentId: string, before: readonly PhotoRegion[], after: readonly PhotoRegion[],
    people: readonly PersonId[], toast?: MutationToast): { written: boolean; linked: boolean } {
    const att = DataManager.getMedia(attachmentId);
    if (!att) return { written: false, linked: false };
    const link = people.filter(id => !!DataManager.getPerson(id) && !mediaAt(att, { personId: id }));
    let written = false;
    let linked = false;
    DataManager.runBatch(null, () => {
        const target = applyRegionEdit(att.regions ?? [], regionEditBetween(before, after));
        written = DataManager.setMediaRegions(attachmentId, target);
        if (written) for (const id of link) linked = DataManager.addMediaPlace(attachmentId, { personId: id }) || linked;
    }, toast);
    return { written, linked };
}

// ==================== THE AGENT'S PROPOSALS (§4) ====================

/** The proposals of a photo: how many, how many uncertain, how many of people. */
export function proposalCounts(list: readonly PhotoRegion[]): { n: number; low: number; people: number } {
    let n = 0, low = 0, people = 0;
    for (const r of list) {
        if (r.state !== 'proposal') continue;
        n++;
        if (r.confidence === 'low') low++;
        if (r.kind === 'person') people++;
    }
    return { n, low, people };
}

/** A proposal taken as the person's own frame: confirmed, by them, nobody in it (a "Perhaps" is never assigned). */
export function acceptedProposal(r: PhotoRegion): PhotoRegion {
    if (r.state !== 'proposal') return r;
    return { ...regionWithWho(r, { unknown: r.kind }), by: 'user' };
}

/** Confirm all: every proposal (the uncertain ones too) a confirmed frame of the person, without people. */
export function confirmAllProposals(list: readonly PhotoRegion[]): PhotoRegion[] {
    return list.map(r => r.state === 'proposal' ? acceptedProposal(r) : r);
}

/** Discard all: the proposals gone, the confirmed frames stay. */
export function dropAllProposals(list: readonly PhotoRegion[]): PhotoRegion[] {
    return list.filter(r => r.state !== 'proposal');
}

/** The proposal's "Perhaps" (§4): its suggested person or house, when the tree has it. */
export function proposalMaybe(r: PhotoRegion): { personId: PersonId } | { houseId: string } | null {
    if (r.state !== 'proposal') return null;
    if (r.kind === 'person' && r.suggestPersonId) return { personId: r.suggestPersonId };
    if (r.kind === 'house' && r.suggestHouseId) return { houseId: r.suggestHouseId };
    return null;
}
