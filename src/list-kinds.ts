/**
 * What a stored list is a list of (spec 191, data version 34): people (no `kind`, every list made before), houses or
 * files. All are kept in one array (StromData.personLists) and one GEDCOM record (`_STROM_LIST`), so a tree, a backup
 * and a research carry them the same way; whoever works with people takes the lists of people only.
 *
 * A kind this app does not know (a newer app's) is neither: kept exactly as it came, never shown and never written into.
 */

import type { ItemListSort, ListFileItem, ListHouseItem, PersonList, RuleNode } from './types.js';

export type ListKind = 'people' | 'houses' | 'media' | 'other';
export type ItemListKind = 'houses' | 'media';

/** A list of houses or of files. */
export type ItemList = PersonList & { kind: ItemListKind };

/** What the list is of; without a kind (or with one that is no word) a list of people. */
export function listKindOf(list: { kind?: unknown }): ListKind {
    const { kind } = list;
    if (typeof kind !== 'string' || !kind || kind === 'people') return 'people';
    return kind === 'houses' || kind === 'media' ? kind : 'other';
}

export function isPeopleList(list: { kind?: unknown }): boolean {
    return listKindOf(list) === 'people';
}

export function isItemList(list: PersonList): list is ItemList {
    const kind = listKindOf(list);
    return kind === 'houses' || kind === 'media';
}

/** The lists of people among them (the same array when there is no other). */
export function peopleListsOf(lists: PersonList[] | undefined): PersonList[] | undefined {
    if (!lists?.some(l => !isPeopleList(l))) return lists;
    const out = lists.filter(isPeopleList);
    return out.length ? out : undefined;
}

/** `data` left with its lists of people only (mutates it): what an output that goes to someone else may carry (P3). */
export function dropItemLists(data: { personLists?: PersonList[] }): void {
    const kept = peopleListsOf(data.personLists);
    if (kept === data.personLists) return;
    if (kept) data.personLists = kept; else delete data.personLists;
}

/** How an automatic list of houses or files is ordered when nothing else is chosen: it has no order made by hand. */
export const AUTO_ITEM_SORT: Readonly<Record<ItemListKind, ItemListSort>> = { houses: 'place', media: 'date' };

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const word = (v: unknown): v is string => typeof v === 'string' && !!v;

/** The keys a list's file may be found by: the original's hash, the tree's attachment, the research's number. */
export const FILE_KEYS = ['sha', 'att', 'file'] as const;

/** The stored houses of a list: each once (the first stays), one without a key left out; all else as it came. */
export function sanitizeHouseItems(raw: unknown): ListHouseItem[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.filter((r): r is ListHouseItem => {
        if (!isObject(r) || !word(r.house) || seen.has(r.house)) return false;
        seen.add(r.house);
        return true;
    });
}

/** The stored files of a list: each once (by its strongest key), one without any key left out; all else as it came. */
export function sanitizeFileItems(raw: unknown): ListFileItem[] {
    if (!Array.isArray(raw)) return [];
    const seen = new Set<string>();
    return raw.filter((r): r is ListFileItem => {
        if (!isObject(r)) return false;
        const key = FILE_KEYS.find(k => word(r[k]));
        if (!key || seen.has(`${key}:${r[key]}`)) return false;
        seen.add(`${key}:${r[key]}`);
        return true;
    });
}

/**
 * A stored list of another kind than people as the app can use it, or null (no id). Nothing of it is dropped or
 * rewritten: its order, notes, highlight and any field of a newer app stay as they came, people an older
 * research wrote into it too (never shown; the next change here empties them).
 */
export function sanitizeOtherList(raw: Record<string, unknown>): PersonList | null {
    if (!word(raw.id)) return null;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) if (v !== undefined && !k.startsWith('__')) out[k] = v;
    out.name = typeof raw.name === 'string' ? raw.name : '';
    out.updated = typeof raw.updated === 'string' ? raw.updated : '';
    out.personIds = Array.isArray(raw.personIds) ? raw.personIds.filter(word) : [];
    const kind = listKindOf(raw);
    if (kind === 'other') return out as unknown as PersonList;
    out.dynamic = false;
    out.sort = word(raw.sort) ? raw.sort : 'manual';
    if (kind === 'houses') out.houses = sanitizeHouseItems(raw.houses);
    else out.media = sanitizeFileItems(raw.media);
    return out as unknown as PersonList;
}

/**
 * Two versions of one list where one lost its kind: a list's kind never changes once made, so the one without it went
 * through an app that drops what it does not know (3.37.0–3.38.0). `newer` (without a kind) gives what that app could
 * change — the name and the highlight — the rest comes from `whole`.
 */
export function withKindRestored(newer: PersonList, whole: PersonList): PersonList {
    return {
        ...whole,
        ...(newer.name ? { name: newer.name } : {}),
        ...(newer.alert !== undefined ? { alert: newer.alert } : {}),
        personIds: [],
        updated: newer.updated,
    };
}

/** The rule with the name kept beside each list it leads to as `nameOf` gives it (undefined: as it is); the same node when none changed. */
export function ruleWithListNames<N extends RuleNode>(node: N, nameOf: (listId: string) => string | undefined): N {
    if (node.t === 'group') {
        const items = node.items.map(n => ruleWithListNames(n, nameOf));
        return items.some((n, i) => n !== node.items[i]) ? { ...node, items } : node;
    }
    const p = node.p as { listId?: string; listName?: string };
    const name = p.listId ? nameOf(p.listId) : undefined;
    return name === undefined || name === p.listName ? node : { ...node, p: { ...p, listName: name } } as N;
}

/**
 * The lists after others were deleted (`names`: the last name of each by its id): a rule leading to one keeps that name,
 * so that it is said as missing by the name it was known by (spec 202). `updated` stays, the list is the same one; a
 * rule this app cannot read stays as it came. The same array when nothing changes.
 */
export function listsWithLastNames(lists: PersonList[], names: ReadonlyMap<string, string>): PersonList[] {
    if (!names.size) return lists;
    const next = lists.map(l => {
        const root = l.custom?.root && ruleWithListNames(l.custom.root, id => names.get(id));
        return root && root !== l.custom!.root ? { ...l, custom: { ...l.custom!, root } } : l;
    });
    return next.some((l, i) => l !== lists[i]) ? next : lists;
}
