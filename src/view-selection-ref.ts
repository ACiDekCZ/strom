/**
 * The window's selection of people (spec 098 §0.1): what a selection is and
 * its text form. No imports beyond types, so the settings can read it.
 * Re-exported by src/view-selection.ts.
 */

import type { PersonId } from './types.js';
import type { FamilyAxes, FamilyRing, RodId } from './lineage.js';

export type SelectionRef =
    | { kind: 'rod'; rodId: RodId }
    | { kind: 'ancestors'; personId: PersonId; generations?: number }   // undefined = all
    | { kind: 'descendants'; personId: PersonId; generations?: number }
    | { kind: 'line'; directionId: string }
    | { kind: 'list'; listId: string }
    /**
     * A person's family (spec 164 §3): by a circle of kinship (absent = 1), or
     * by own axes from "Edit…" (§5; then the circle is not used).
     */
    | { kind: 'family'; personId: PersonId; ring?: FamilyRing; axes?: FamilyAxes };

export type SelectionKind = SelectionRef['kind'];

export interface WindowSelection {
    /** null = no selection (the whole tree). */
    ref: SelectionRef | null;
    /** "Hide others" (§8): only meaningful with a ref. */
    hideOthers: boolean;
}

/** Why a selection is gone (the toast of §7). */
export type GoneReason = 'list' | 'rod' | 'line' | 'person';

/** A selection's name for the toolbar, the pill and the map's scope: "Ancestors:" + "Anna Nováková". */
export interface SelectionLabel {
    prefix: string;
    name: string;
    /**
     * A person's family (spec 164 §3): the circle after the name ("circle 2",
     * "custom"), its number alone for the phone ("2"), and the name short
     * ("M. Bramborníková").
     */
    ring?: { text: string; num: string; shortName: string };
}

const KIND_CODE: Record<SelectionKind, string> = { rod: 'rod', ancestors: 'anc', descendants: 'des', line: 'line', list: 'list', family: 'fam' };
const CODE_KIND: Record<string, SelectionKind> = { rod: 'rod', anc: 'ancestors', des: 'descendants', line: 'line', list: 'list', fam: 'family' };

/** A circle of kinship (1 … 4, 'all'), else undefined. */
export function familyRingOf(v: unknown): FamilyRing | undefined {
    return v === 1 || v === 2 || v === 3 || v === 4 || v === 'all' ? v : undefined;
}

/** A generation count of an axis (0 and more, whole) or 'all'. */
function axisDepth(v: unknown): number | 'all' | undefined {
    if (v === 'all') return 'all';
    return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : undefined;
}

/** Own axes read from storage or text, checked (undefined when they are not). */
export function sanitizeFamilyAxes(raw: unknown): FamilyAxes | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as Record<string, unknown>;
    const up = axisDepth(r.up);
    const down = axisDepth(r.down);
    const via = r.via === 'both' || r.via === 'father' || r.via === 'mother' ? r.via : undefined;
    const width = r.width === 'line' || r.width === 'siblings' || r.width === 'cousins' ? r.width : undefined;
    const spouses = r.spouses === 'none' || r.spouses === 'spouses' || r.spouses === 'families' ? r.spouses : undefined;
    if (up === undefined || down === undefined || !via || !width || !spouses) return undefined;
    const axes: FamilyAxes = { up, via, down, width, spouses };
    const cousins = axisDepth(r.cousins);
    if (width === 'cousins' && cousins !== undefined && cousins !== 0) axes.cousins = cousins;
    return axes;
}

/** The text of a family selection after the person: '' (circle 1), ':<1-4|all>', ':x:<up>.<via>.<down>.<width>.<cousins|->.<spouses>'. */
function familyTail(ref: Extract<SelectionRef, { kind: 'family' }>): string {
    const axes = ref.axes ? sanitizeFamilyAxes(ref.axes) : undefined;
    if (axes) return `:x:${axes.up}.${axes.via}.${axes.down}.${axes.width}.${axes.cousins ?? '-'}.${axes.spouses}`;
    const ring = familyRingOf(ref.ring) ?? 1;
    return ring === 1 ? '' : `:${ring}`;
}

/** The family selection of a text's tail (after the person), or null. */
function familyOfTail(personId: PersonId, tail: string[]): SelectionRef | null {
    if (tail.length === 0) return { kind: 'family', personId };
    if (tail.length === 1) {
        const ring = familyRingOf(tail[0] === 'all' ? 'all' : /^\d$/.test(tail[0]) ? Number(tail[0]) : undefined);
        if (!ring) return null;
        return ring === 1 ? { kind: 'family', personId } : { kind: 'family', personId, ring };
    }
    if (tail.length !== 2 || tail[0] !== 'x') return null;
    const f = tail[1].split('.');
    if (f.length !== 6) return null;
    const num = (v: string): number | 'all' | undefined => v === 'all' ? 'all' : /^\d+$/.test(v) ? Number(v) : undefined;
    if (f[4] !== '-' && num(f[4]) === undefined) return null;
    const axes = sanitizeFamilyAxes({ up: num(f[0]), via: f[1], down: num(f[2]), width: f[3], cousins: f[4] === '-' ? undefined : num(f[4]), spouses: f[5] });
    return axes ? { kind: 'family', personId, axes } : null;
}

/** A valid generation limit (1 and more, whole), else undefined (= all). */
export function generationsOf(v: unknown): number | undefined {
    return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : undefined;
}

/** "rod:<id>", "anc:<person>[:<generations>]", "des:…", "line:<id>", "list:<id>", "fam:<person>[:<ring>|:x:<axes>]" (ids URI-encoded). */
export function encodeSelectionRef(ref: SelectionRef): string {
    const code = KIND_CODE[ref.kind];
    switch (ref.kind) {
        case 'rod': return `${code}:${encodeURIComponent(ref.rodId)}`;
        case 'ancestors':
        case 'descendants': {
            const g = generationsOf(ref.generations);
            return `${code}:${encodeURIComponent(ref.personId)}${g ? `:${g}` : ''}`;
        }
        case 'line': return `${code}:${encodeURIComponent(ref.directionId)}`;
        case 'list': return `${code}:${encodeURIComponent(ref.listId)}`;
        case 'family': return `${code}:${encodeURIComponent(ref.personId)}${familyTail(ref)}`;
    }
}

/** The ref of encodeSelectionRef; null for anything else. */
export function decodeSelectionRef(text: string | null | undefined): SelectionRef | null {
    if (!text) return null;
    const parts = text.split(':');
    const kind = CODE_KIND[parts[0]];
    if (!kind || parts.length < 2 || !parts[1]) return null;
    let id: string;
    try { id = decodeURIComponent(parts[1]); } catch { return null; }
    if (!id) return null;
    switch (kind) {
        case 'rod': return parts.length === 2 ? { kind, rodId: id as RodId } : null;
        case 'ancestors':
        case 'descendants': {
            if (parts.length > 3) return null;
            if (parts.length === 2) return { kind, personId: id as PersonId };
            const g = generationsOf(Number(parts[2]));
            return g ? { kind, personId: id as PersonId, generations: g } : null;
        }
        case 'line': return parts.length === 2 ? { kind, directionId: id } : null;
        case 'list': return parts.length === 2 ? { kind, listId: id } : null;
        case 'family': return familyOfTail(id as PersonId, parts.slice(2));
    }
}

/** A ref read from storage, checked (null when it is not one). */
export function sanitizeSelectionRef(raw: unknown): SelectionRef | null {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
    switch (r.kind) {
        case 'rod': { const id = str(r.rodId); return id ? { kind: 'rod', rodId: id as RodId } : null; }
        case 'ancestors':
        case 'descendants': {
            const id = str(r.personId);
            if (!id) return null;
            const g = generationsOf(r.generations);
            return { kind: r.kind, personId: id as PersonId, ...(g ? { generations: g } : {}) };
        }
        case 'line': { const id = str(r.directionId); return id ? { kind: 'line', directionId: id } : null; }
        case 'list': { const id = str(r.listId); return id ? { kind: 'list', listId: id } : null; }
        case 'family': {
            const id = str(r.personId);
            if (!id) return null;
            const axes = sanitizeFamilyAxes(r.axes);
            if (axes) return { kind: 'family', personId: id as PersonId, axes };
            const ring = familyRingOf(r.ring);
            return ring && ring !== 1 ? { kind: 'family', personId: id as PersonId, ring } : { kind: 'family', personId: id as PersonId };
        }
        default: return null;
    }
}

export function sameSelectionRef(a: SelectionRef | null, b: SelectionRef | null): boolean {
    if (!a || !b) return a === b;
    return encodeSelectionRef(a) === encodeSelectionRef(b);
}
