/**
 * The kind shown in the overview's "What the research knows" (spec 052 §3):
 * all of it, its conflicts, its hypotheses or its houses (spec 145 T9 §7).
 * Chosen while the overview is open, never kept.
 */

export type KnowsKind = 'all' | 'con' | 'hyp' | 'house';

/** The kind of one row of the section. */
export type KnowsRowKind = Exclude<KnowsKind, 'all'>;

/** The kinds a chip is offered for, in the chips' order. */
export const KNOWS_ROW_KINDS: readonly KnowsRowKind[] = ['con', 'hyp', 'house'];

/**
 * Which kind is shown, whether the chips are offered and which kinds they
 * offer: a kind without an item is not offered, and with one kind left there
 * are no chips at all (a choice of a kind no longer there shows All).
 */
export function knowsKindChoice(conflicts: number, hypotheses: number, houses: number, chosen: KnowsKind): { kind: KnowsKind; chips: boolean; kinds: KnowsRowKind[] } {
    const count: Record<KnowsRowKind, number> = { con: conflicts, hyp: hypotheses, house: houses };
    const present = KNOWS_ROW_KINDS.filter(k => count[k] > 0);
    const chips = present.length >= 2;
    const kind = chips && (chosen === 'all' || present.includes(chosen)) ? chosen : 'all';
    return { kind, chips, kinds: chips ? present : [] };
}

/** A row of the kind `of` is shown under `kind`. */
export function knowsKindShows(kind: KnowsKind, of: KnowsRowKind): boolean {
    return kind === 'all' || kind === of;
}

/** The kind of a row by its key in the section ("c:…" a conflict, "x:…" a house, else a hypothesis). */
export function knowsKindOfKey(key: string): KnowsRowKind {
    return key.startsWith('c:') ? 'con' : key.startsWith('x:') ? 'house' : 'hyp';
}
