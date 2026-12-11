/**
 * The person merge dialog's defaults (spec 178 §9): which of the two persons
 * is kept, which value of a conflicting field is taken, why, and which form
 * of the name not taken is kept as another form of the name.
 *
 * Pure: reads the tree, changes nothing.
 */

import type { FactStatus, Person, StromData } from './types.js';
import { parseFlexDate } from './dates.js';
import { factIsCited } from './reliability.js';
import { factConfirmation, researchConfirmation } from './verify.js';
import { personMedia } from './media.js';

/** Why a value is taken by default (shown quietly beside it). */
export type MergeWhy = 'source' | 'confirmed' | 'precise' | 'richer';

export interface ConflictDefault {
    choice: 'keep' | 'other';
    /** null: nothing speaks for either value, the kept person's stays. */
    why: MergeWhy | null;
}

/** The conflicting fields the dialog shows, by the fact they belong to. */
const FIELD_FACT: Readonly<Record<string, 'name' | 'birth' | 'death'>> = {
    firstName: 'name', lastName: 'name',
    birthDate: 'birth', birthPlace: 'birth',
    deathDate: 'death', deathPlace: 'death',
};

const FACT_STATUS: Readonly<Record<'name' | 'birth' | 'death', 'nameStatus' | 'birthStatus' | 'deathStatus'>> = {
    name: 'nameStatus', birth: 'birthStatus', death: 'deathStatus',
};

/** A status of the research that stands for the value (a lead or a possibility does not). */
const STRONG_STATUS: ReadonlySet<FactStatus> = new Set<FactStatus>(['proven', 'probable']);

/** The name fields: the form not taken is kept as another form of the name. */
export const NAME_FIELDS: ReadonlySet<string> = new Set(['firstName', 'lastName']);

/** The person's own fields counted by `personRichness` (a value each). */
const RICH_FIELDS = [
    'lastName', 'birthDate', 'birthPlace', 'birthAddress', 'deathDate', 'deathPlace', 'deathCause',
    'deathAddress', 'notes', 'refn', 'question', 'titleBefore', 'titleAfter', 'marriedSurname', 'photo',
] as const satisfies readonly (keyof Person)[];

/**
 * How much the tree knows of a person: the fields filled in, the links
 * (parents, unions, children), the events, the citations and the files.
 */
export function personRichness(data: StromData, p: Person): number {
    let n = p.firstName && p.firstName !== '?' ? 1 : 0;
    for (const key of RICH_FIELDS) if (typeof p[key] === 'string' && (p[key] as string).trim()) n++;
    if (p.isDeceased !== undefined) n++;
    if (p.story) n++;
    n += (p.nameVariants?.length ?? 0) + (p.emails?.length ?? 0);
    n += p.parentIds.length + p.partnerships.length + p.childIds.length;
    n += p.events?.length ?? 0;
    n += (p.sourceIds?.length ?? 0) + (p.birthSourceIds?.length ?? 0) + (p.deathSourceIds?.length ?? 0);
    for (const ev of p.events ?? []) n += ev.sourceIds?.length ?? 0;
    n += personMedia(data, p.id).length;
    return n;
}

/**
 * The person kept by default of `opened` (the one the dialog was opened
 * from) and `other`: the richer one; on a tie, the opened one.
 */
export function defaultKeep(data: StromData, opened: Person, other: Person): Person {
    return personRichness(data, other) > personRichness(data, opened) ? other : opened;
}

/** The value of a fact stands on a source (`source`), a confirmation or a strong status (`confirmed`), or nothing. */
function backing(data: StromData, p: Person, fact: 'name' | 'birth' | 'death'): 'source' | 'confirmed' | null {
    const status = p[FACT_STATUS[fact]];
    if (factConfirmation(p, fact) || researchConfirmation(p, fact) || (status && STRONG_STATUS.has(status))) return 'confirmed';
    if (factIsCited(data, p, fact)) return 'source';
    return null;
}

/** How precise a stored date is: a day 3, a month 2, a year 1, an estimate or a range 0, none or unreadable -1. */
export function datePrecision(value: string | undefined): number {
    const d = parseFlexDate(value);
    if (!d) return -1;
    if (d.qualifier || d.end || d.period) return 0;
    if (d.day) return 3;
    if (d.month) return 2;
    return 1;
}

/**
 * The value of a conflicting field taken by default (decision 3 of spec 178):
 * one with a source or a confirmation wins; otherwise the more precise date;
 * otherwise, for a name, the richer person's; otherwise the kept person's.
 */
export function defaultConflictChoice(data: StromData, keep: Person, other: Person, field: string,
    richness?: { keep: number; other: number }): ConflictDefault {
    const fact = FIELD_FACT[field];
    if (fact) {
        const k = backing(data, keep, fact);
        const o = backing(data, other, fact);
        if (k && !o) return { choice: 'keep', why: k };
        if (o && !k) return { choice: 'other', why: o };
    }
    if (field.endsWith('Date')) {
        const k = datePrecision((keep as unknown as Record<string, string | undefined>)[field]);
        const o = datePrecision((other as unknown as Record<string, string | undefined>)[field]);
        if (k !== o) return { choice: k > o ? 'keep' : 'other', why: 'precise' };
    }
    if (NAME_FIELDS.has(field)) {
        const r = richness ?? { keep: personRichness(data, keep), other: personRichness(data, other) };
        if (r.keep !== r.other) return { choice: r.keep > r.other ? 'keep' : 'other', why: 'richer' };
    }
    return { choice: 'keep', why: null };
}

/**
 * The forms of the name not taken (a name field's losing value, as a whole
 * name with the other part the merged person ends with), to be kept in the
 * kept person's `nameVariants`: none twice, none the person already has,
 * none equal to the name the merged person ends with.
 */
export function namesNotTaken(keep: Person, conflicts: ReadonlyArray<{ field: string; keepValue: string; otherValue: string }>,
    resolutions: ReadonlyMap<string, 'keep' | 'other'>): string[] {
    const final: Record<string, string> = { firstName: keep.firstName, lastName: keep.lastName };
    for (const c of conflicts) if (NAME_FIELDS.has(c.field) && resolutions.get(c.field) === 'other') final[c.field] = c.otherValue;
    const known = new Set([...(keep.nameVariants ?? []), final.firstName ?? '', final.lastName ?? ''].map(v => v.trim().toLowerCase()));
    const out: string[] = [];
    for (const c of conflicts) {
        if (!NAME_FIELDS.has(c.field)) continue;
        const lost = (resolutions.get(c.field) === 'other' ? c.keepValue : c.otherValue).trim();
        if (!lost || known.has(lost.toLowerCase())) continue;
        // A whole name, as a form of the name is one (spec 178 K11): the
        // surname not taken with the given names kept, and the other way
        // round — a GEDCOM reader then finds the surname in it, not a given name.
        const form = (c.field === 'lastName' ? `${final.firstName ?? ''} ${lost}` : `${lost} ${final.lastName ?? ''}`).replace(/\s+/g, ' ').trim();
        if (known.has(form.toLowerCase())) continue;
        known.add(lost.toLowerCase());
        known.add(form.toLowerCase());
        out.push(form);
    }
    return out;
}
