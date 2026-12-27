/**
 * Texts of the import and merge guide (spec 134) put together from data:
 * no DOM here, so the steps and the tests share them.
 */

import { strings } from '../strings.js';
import type { GedcomDroppedTag } from '../ged-parser.js';
import type { PlanSource } from './plan.js';

type Named = Pick<PlanSource, 'kind' | 'label'>;

/** The import comes from a tree of the app (a whole one or a selection of it), not from a file. */
export function isTreeSource(source: Pick<PlanSource, 'kind'>): boolean {
    return source.kind === 'tree' || source.kind === 'view';
}

/** The import by its kind: "tree Lhotečtí", "file rod.ged" (spec 204 §7). */
export function sourceName(source: Named): string {
    const W = strings.mergeWizard;
    return isTreeSource(source) ? W.colTree(source.label) : W.colFile(source.label);
}

/** "from the tree Lhotečtí", "from the file rod.ged". */
export function sourceFrom(source: Named): string {
    const W = strings.mergeWizard;
    return isTreeSource(source) ? W.fromTree(source.label) : W.fromFile(source.label);
}

/** "in the tree Lhotečtí", "in the file rod.ged". */
export function sourceWhere(source: Named): string {
    const W = strings.mergeWizard;
    return isTreeSource(source) ? W.whereTree(source.label) : W.whereFile(source.label);
}

/** "as in the tree Lhotečtí", "as in the file rod.ged": whose relations apply (spec 204 §7). */
export function sourceBy(source: Named): string {
    const W = strings.mergeWizard;
    return isTreeSource(source) ? W.relByTree(source.label) : W.relByFile(source.label);
}

/** The source's name when it is a tree, for a sentence that names both trees; undefined for a file. */
export function sourceTreeName(source: Named | null | undefined): string | undefined {
    return source && isTreeSource(source) ? source.label : undefined;
}

/** How far a saved merge is, as the counts of its save tell it. */
export interface MergeLeft {
    reviewed: number;
    total: number;
    pending?: number;
    pendingGroups?: number;
}

/**
 * What a saved merge still waits for, in the words and the numbers of the
 * guide's task line (spec 204 §9): the pairs and the groups to decide, or
 * that everything is decided. A merge saved without those counts (an older
 * version, or before its comparison) says how many people were gone through.
 */
export function mergeLeft(stats: MergeLeft): { texts: string[]; waits: boolean } {
    const W = strings.mergeWizard;
    if (stats.pending === undefined && stats.pendingGroups === undefined) {
        return { texts: [strings.merge.reviewedCount(stats.reviewed, stats.total)], waits: false };
    }
    const texts = [
        ...(stats.pending ? [W.pendingLeft(stats.pending)] : []),
        ...(stats.pendingGroups ? [W.pendingGroupsLeft(stats.pendingGroups)] : []),
    ];
    return texts.length ? { texts, waits: true } : { texts: [W.allDecided], waits: false };
}

/** What closing the guide says about the decisions made: the pairs decided of those asked about, and the groups that still wait. */
export function closeText(pairs: { decided: number; of: number }, groupsLeft: number): string {
    const W = strings.mergeWizard;
    return (pairs.of ? W.closeMsg(pairs.decided, pairs.of) : W.closeMsgPlain) + (groupsLeft ? ` ${W.closeGroups(groupsLeft)}` : '');
}

/** How many kinds of not taken over lines step 1 names in its line; the rest is behind "Show all". */
export const NOT_TAKEN_SHOWN = 3;

/**
 * The line of step 1 "The tree will not take over: …" (§3, K1.2): the most
 * frequent kinds of the file's lines the tree has no place for, with their
 * count and an example; "…" when there are more. Empty when the tree takes
 * over everything.
 */
export function notTakenLine(stats: { droppedTags?: readonly GedcomDroppedTag[] } | null | undefined): string {
    const dropped = (stats?.droppedTags ?? []).filter(d => d.count > 0);
    if (dropped.length === 0) return '';
    const t = strings.mergeWizard;
    const items = dropped.slice(0, NOT_TAKEN_SHOWN).map(d => t.notTakenItem(d.label ?? d.tag, d.count, d.example));
    if (dropped.length > NOT_TAKEN_SHOWN) items.push('…');
    return t.notTaken(items.join(', '));
}

/**
 * "Save list…" of step 1 (§3, K1.6): every kind of line the tree does not
 * take over, one per line under the file's name, for a .txt file.
 */
export function notTakenText(sourceLabel: string, dropped: readonly GedcomDroppedTag[]): string {
    const t = strings.mergeWizard;
    const lines = dropped.filter(d => d.count > 0).map(d => t.notTakenItem(d.label ? `${d.tag} – ${d.label}` : d.tag, d.count, d.example));
    return [`${t.notTakenTitle}: ${sourceLabel}`, '', ...lines, ''].join('\n');
}
