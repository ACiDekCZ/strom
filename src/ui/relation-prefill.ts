/**
 * What Add parent / partner / child / sibling fills in before anything is
 * typed (spec 178 §1, K1.1, K1.2): the surname the family gives and the
 * birth place the family most likely gives, each with where it came from.
 * Pure functions of the tree and the dialog's context, no DOM: the dialog
 * (relation-modal.ts) shows the value in the field and the source under it.
 *
 * Only the anchor's own relations are read (its parents, partners, children,
 * siblings) — never a pass over the whole tree while typing.
 */

import type { Gender, PartnershipId, Person, PersonId, RelationType, StromData } from '../types.js';
import { feminineFormIn, masculineFormInTree, isGapOnlyName } from '../surnames.js';
import { dateSortKey } from '../dates.js';

export interface PrefillContext {
    /** The person the dialog was opened from (the anchor). */
    personId: PersonId;
    relationType: RelationType;
    /** Add child: the other parent chosen in the dialog (undefined = a new unknown one). */
    otherParentId?: PersonId;
}

export interface SurnamePrefill {
    value: string;
    from: 'father' | 'mother' | 'child' | 'sibling';
    /** The source's surname was turned into its feminine form. */
    feminine: boolean;
}

export type PlacePrefill =
    | { value: string; from: 'parentsMarriage' }
    | { value: string; from: 'sibling'; siblingName: string };

/** A person of the tree, not a "?" stand-in. */
function realPerson(data: StromData, id: PersonId | undefined): Person | null {
    const p = id ? data.persons[id] : undefined;
    return p && !p.isPlaceholder ? p : null;
}

/** A person's birth surname, '' where there is none to pass on ("?", only unreadable places). */
function surnameOf(p: Person): string {
    const name = (p.lastName ?? '').trim();
    return !name || name === '?' || isGapOnlyName(name) ? '' : name;
}

/**
 * A surname of several words or parts ("von Berg", "Dvořáček-Hohenstein")
 * keeps its form for anyone: the rules decline single words only.
 */
function declinable(surname: string): boolean {
    return !/[\s\-‐‑–]/u.test(surname);
}

/**
 * The surname in the form for a person of this sex: a woman's feminine form
 * where the tree's rules give one (Ostrovid → Ostrovidová, Jaworski →
 * Jaworska; Berg on an English tree, Rossi, Smith stay); a man's (and an
 * unknown sex's) the masculine one of a feminine surname (Ostrovidová →
 * Ostrovid).
 */
export function surnameForSex(surname: string, gender: Gender, data: StromData): { value: string; feminine: boolean } {
    if (!declinable(surname)) return { value: surname, feminine: false };
    if (gender === 'female') {
        const f = feminineFormIn(surname, data);
        return f && f !== surname ? { value: f, feminine: true } : { value: surname, feminine: false };
    }
    return { value: masculineFormInTree(surname, data) ?? surname, feminine: false };
}

/**
 * The surname a new relative starts with, or null for none:
 * - a child: the father's (the man among the anchor and the chosen other
 *   parent), else the mother's;
 * - a father (a parent who is a man): the child's, masculine;
 * - a sibling: the anchor's birth surname;
 * - a mother, a partner, a parent of unknown sex: none (a woman's surname at
 *   birth is another family's).
 * Each in the form for the new person's sex.
 */
export function prefillSurname(data: StromData, ctx: PrefillContext, gender: Gender): SurnamePrefill | null {
    const anchor = realPerson(data, ctx.personId);
    if (!anchor) return null;
    const make = (surname: string, from: SurnamePrefill['from']): SurnamePrefill | null => {
        if (!surname) return null;
        const form = surnameForSex(surname, gender, data);
        return { value: form.value, from, feminine: form.feminine };
    };
    switch (ctx.relationType) {
        case 'child': {
            const parents = [anchor, realPerson(data, ctx.otherParentId)].filter((p): p is Person => !!p);
            const father = parents.find(p => p.gender === 'male' && surnameOf(p));
            if (father) return make(surnameOf(father), 'father');
            const mother = parents.find(p => p.gender === 'female' && surnameOf(p));
            return mother ? make(surnameOf(mother), 'mother') : null;
        }
        case 'parent':
            return gender === 'male' ? make(surnameOf(anchor), 'child') : null;
        case 'sibling':
            return make(surnameOf(anchor), 'sibling');
        case 'partner':
            return null;
    }
    return null;
}

/** The place of the wedding of two people (their union's start place), '' where none is known. */
function weddingPlace(data: StromData, a: PersonId, b: PersonId | undefined): string {
    if (!b) return '';
    const person = data.persons[a];
    for (const pid of person?.partnerships ?? []) {
        const u = data.partnerships[pid];
        if (!u) continue;
        if ((u.person1Id === a && u.person2Id === b) || (u.person1Id === b && u.person2Id === a)) {
            return (u.startPlace ?? '').trim();
        }
    }
    return '';
}

/**
 * The youngest of these people with a birth place: the latest birth date;
 * among people without one, the last in order (children are kept in birth
 * order).
 */
function youngestWithPlace(data: StromData, ids: readonly PersonId[]): Person | null {
    let best: Person | null = null;
    let bestKey = '';
    for (const id of ids) {
        const p = realPerson(data, id);
        if (!p || !(p.birthPlace ?? '').trim()) continue;
        const key = dateSortKey(p.birthDate);
        // A dated one beats an undated one; among equals the later in order wins.
        if (!best || (key && key >= bestKey) || (!key && !bestKey)) {
            best = p;
            bestKey = key;
        }
    }
    return best;
}

/**
 * The birth place a new child or sibling starts with, or null: the place of
 * the parents' wedding, else the birth place of the youngest sibling who has
 * one. A parent or partner starts without one.
 */
export function prefillBirthPlace(data: StromData, ctx: PrefillContext): PlacePrefill | null {
    const anchor = data.persons[ctx.personId];
    if (!anchor) return null;
    let siblings: PersonId[];
    if (ctx.relationType === 'child') {
        const wedding = weddingPlace(data, anchor.id, ctx.otherParentId);
        if (wedding) return { value: wedding, from: 'parentsMarriage' };
        // The children of this couple; with a new unknown other parent, all of the anchor's.
        siblings = anchor.childIds.filter(cid => !ctx.otherParentId || (data.persons[cid]?.parentIds ?? []).includes(ctx.otherParentId));
    } else if (ctx.relationType === 'sibling') {
        const [p1, p2] = anchor.parentIds;
        const wedding = p1 ? weddingPlace(data, p1, p2) : '';
        if (wedding) return { value: wedding, from: 'parentsMarriage' };
        // The anchor and every child of its parents, in their order.
        const seen = new Set<PersonId>();
        siblings = [];
        for (const parentId of anchor.parentIds) {
            for (const cid of data.persons[parentId]?.childIds ?? []) {
                if (!seen.has(cid)) { seen.add(cid); siblings.push(cid); }
            }
        }
        if (!seen.has(anchor.id)) siblings.push(anchor.id);
    } else {
        return null;
    }
    const youngest = youngestWithPlace(data, siblings);
    if (!youngest) return null;
    const name = (youngest.firstName ?? '').trim().split(/\s+/)[0] ?? '';
    return { value: (youngest.birthPlace ?? '').trim(), from: 'sibling', siblingName: name };
}

/**
 * The child a new child of the dialog may be the twin of (spec 178 §3,
 * K2.2): the last one added in this open of the dialog (`addedIds`, in the
 * order added) that is the couple's, else the couple's child with the latest
 * birth date. A couple only: with a new unknown other parent, the children
 * added in this open alone. Null for any other relation.
 */
export function twinSource(data: StromData, ctx: PrefillContext, addedIds: readonly PersonId[]): Person | null {
    if (ctx.relationType !== 'child') return null;
    const ofCouple = (p: Person): boolean => !ctx.otherParentId || p.parentIds.includes(ctx.otherParentId);
    for (let i = addedIds.length - 1; i >= 0; i--) {
        const p = realPerson(data, addedIds[i]);
        if (p && p.parentIds.includes(ctx.personId) && ofCouple(p)) return p;
    }
    if (!ctx.otherParentId) return null;
    let best: Person | null = null;
    let bestKey = '';
    for (const cid of data.persons[ctx.personId]?.childIds ?? []) {
        const p = realPerson(data, cid);
        const key = p && ofCouple(p) ? dateSortKey(p.birthDate) : '';
        if (p && key && key >= bestKey) {
            best = p;
            bestKey = key;
        }
    }
    return best;
}

/** An earlier marriage of the anchor with no end recorded, asked about in Add partner (spec 178 §4, K3.2). */
export interface OpenMarriage {
    partnershipId: PartnershipId;
    partner: Person;
}

/**
 * The anchor's marriages without an end: married (not divorced, not a
 * partnership), no end date, a partner who is somebody (no "?" stand-in),
 * in the anchor's order of unions.
 */
export function openMarriages(data: StromData, anchorId: PersonId): OpenMarriage[] {
    const anchor = data.persons[anchorId];
    if (!anchor) return [];
    const out: OpenMarriage[] = [];
    for (const uid of anchor.partnerships) {
        const u = data.partnerships[uid];
        if (!u || u.status !== 'married' || u.endDate || u.noCouple) continue;
        const partner = realPerson(data, u.person1Id === anchorId ? u.person2Id : u.person1Id);
        if (partner) out.push({ partnershipId: u.id, partner });
    }
    return out;
}
