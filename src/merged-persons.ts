/**
 * People merged here into another person, by their research ids: remembered
 * on the tree's research link (`ResearchLink.mergedPersons`) and written in
 * the head of a file for the research (`1 _STROM_MERGED P0002` /
 * `2 _INTO P0001`). A number missing from the file is then the kept person's,
 * not somebody deleted. What holds is read from the tree as it is: a person
 * back by Undo is not told, nor one whose kept person is gone too. Pure.
 */

import type { StromData } from './types.js';

export interface MergedPerson { from: string; into: string }

/** At most so many are remembered and written (the newest stay). */
export const MERGED_MOST = 50;

const refOf = (value: unknown): string => typeof value === 'string' && /^P\d{1,7}$/.test(value.trim()) ? value.trim() : '';
/** P2 and P0002 are one person, as the research reads them. */
const numOf = (ref: string): number => Number(ref.slice(1));

/** `list` with one more: the person it takes away stands no longer as merged elsewhere before. */
export function withMerged(list: readonly MergedPerson[] | undefined, from: unknown, into: unknown): MergedPerson[] {
    const f = refOf(from), i = refOf(into);
    const all = [...(list ?? [])];
    if (!f || !i || numOf(f) === numOf(i)) return all;
    // The kept person is one of the tree: it was not merged away (it came back since).
    return [...all.filter(m => numOf(m.from) !== numOf(f) && numOf(m.from) !== numOf(i)), { from: f, into: i }].slice(-MERGED_MOST);
}

/** The merges that hold in `data`: the person gone, the chain (A into B, B into C) followed to one who is there. */
export function mergedInFile(list: readonly MergedPerson[], data: Pick<StromData, 'persons'>): MergedPerson[] {
    const here = new Map<number, string>();
    for (const p of Object.values(data.persons)) { const r = refOf(p?.refn); if (r) here.set(numOf(r), r); }
    const next = new Map(list.flatMap(m => refOf(m.from) && refOf(m.into) ? [[numOf(refOf(m.from)), refOf(m.into)] as const] : []));
    const out: MergedPerson[] = [];
    for (const from of new Set(list.map(m => refOf(m.from)).filter(Boolean))) {
        if (here.has(numOf(from))) continue;
        const seen = new Set<number>([numOf(from)]);
        let at = next.get(numOf(from));
        while (at && !here.has(numOf(at)) && !seen.has(numOf(at))) {
            seen.add(numOf(at));
            at = next.get(numOf(at));
        }
        const into = at ? here.get(numOf(at)) : undefined;
        if (into) out.push({ from, into });
    }
    return out.slice(-MERGED_MOST);
}

/** `list` without the person deleted for itself: an older merge of it (undone since) is no more to tell. */
export function withoutMerged(list: readonly MergedPerson[] | undefined, ref: unknown): MergedPerson[] {
    const r = refOf(ref);
    return (list ?? []).filter(m => !r || numOf(m.from) !== numOf(r));
}
