/**
 * The chosen types of the search of the tree (spec 165 §3): shared by the
 * toolbar's list and the panel of all results, in memory only (never
 * stored, never sent). It lasts until the search is closed: × in the field,
 * Esc in an empty field, Cancel on a phone, the query erased.
 */

import type { FtType } from './fulltext-index.js';

let chosen: Set<FtType> | null = null;
const listeners = new Set<() => void>();

/** The chosen types; null: every type ("All"). */
export function getFtTypes(): ReadonlySet<FtType> | null {
    return chosen;
}

function emit(): void {
    for (const fn of [...listeners]) fn();
}

/** Choose the types (null or an empty list: every type). */
export function setFtTypes(types: Iterable<FtType> | null): void {
    const next = types ? new Set(types) : null;
    const norm = next && next.size ? next : null;
    const same = norm === chosen
        || (!!norm && !!chosen && norm.size === chosen.size && [...norm].every(t => chosen!.has(t)));
    if (same) return;
    chosen = norm;
    emit();
}

/** A chip of a type clicked: on from All alone, else turned on or off; the last one off is All again. */
export function toggleFtType(type: FtType): void {
    const next = new Set(chosen ?? []);
    if (next.has(type)) next.delete(type); else next.add(type);
    setFtTypes(next);
}

/** Is a type shown with the choice now? */
export function ftTypeShown(type: FtType, types: ReadonlySet<FtType> | null = chosen): boolean {
    return !types || types.has(type);
}

/** Called after every change of the choice; returns the unsubscribe. */
export function onFtTypes(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}
