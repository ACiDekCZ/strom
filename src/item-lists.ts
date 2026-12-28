/**
 * Lists of houses and of files (spec 191): which house or file of the tree an item is, what of a list is shown and in
 * what order, and the changes of a list. Pure functions; the undo steps are DataManager's (src/data.ts), the stored shape
 * is told in list-kinds.ts.
 *
 * Nothing is guessed: a house is found by its key, else by the one row of the research that names the key among its other
 * keys, else by its record (A…); a file by the original's hash, else by the tree's attachment, else by the research's
 * number (I…), never by its name (another file may have it). A house found no more stays in the list under its last
 * known name, a file found no more is only not shown.
 */

import type { Attachment, HouseId, ItemListSort, ListFileItem, ListHouseItem, PersonList, PersonListAlert, RuleNode, StromData } from './types.js';
import { ALERT_PERSON_NOTE_MAX, cleanNote, clipGraphemes, listIsAuto, sanitizePersonListAlert } from './person-lists-data.js';
import { collectHouses, houseGroups, houseIdsOf, houseMovesOf, houseTitle, rowOfOldKey, type HouseKeyRow, type TreeHouse } from './houses.js';
import { FILE_KEYS, type ItemList, type ItemListKind } from './list-kinds.js';
import { compareHouses } from './places.js';

/** The most items of one list, and the most bytes (UTF-8) of its record in the file (the research's limit, V8). */
export const MAX_LIST_ITEMS = 1500;
export const MAX_LIST_BYTES = 256 * 1024;
/** The longest name kept with an item. */
export const ITEM_NAME_MAX = 200;

export type ListItem = ListHouseItem | ListFileItem;

export const ITEM_SORTS: Readonly<Record<ItemListKind, readonly ItemListSort[]>> = {
    houses: ['manual', 'place', 'name'],
    media: ['manual', 'date', 'name'],
};

/** How the list is ordered; one this app does not offer for its kind reads as the manual order. */
export function itemListSort(list: ItemList): ItemListSort {
    const sort = list.sort as string as ItemListSort;
    return ITEM_SORTS[list.kind].includes(sort) ? sort : 'manual';
}

/** The items of a list in their manual order. */
export function listItems(list: ItemList): readonly ListItem[] {
    return (list.kind === 'houses' ? list.houses : list.media) ?? [];
}

/** The highlight of a list of houses or files, as the app draws it. A list of files gets no marks in the app: its highlight is for a gift only (spec 203). */
export function itemListAlert(list: ItemList): PersonListAlert | null {
    if (!list.alert) return null;
    const symbol: unknown = list.alert.symbol;
    return sanitizePersonListAlert(typeof symbol === 'string' ? { ...list.alert, symbol: { t: 'emoji', v: symbol } } : list.alert);
}

/** What names an item within its list: a house's key, a file's strongest key. */
export function listItemKey(item: ListItem): string {
    if ('house' in item) return item.house;
    const key = FILE_KEYS.find(k => !!item[k]);
    return key ? `${key}:${item[key]}` : '';
}

/** `list` with other items, free of what no list of this kind has (people an older research wrote into it). */
export function withListItems(list: ItemList, items: readonly ListItem[], updated = list.updated): ItemList {
    return { ...list, dynamic: false, personIds: [], [list.kind]: [...items], updated } as ItemList;
}

/** `,"sha":"…"`: what an item of a file without its hash gets in the file (filesWithSha). */
const SHA_BYTES = 73;

/** The bytes of the list's record in a GEDCOM file (a text starting with @ gets one more there, a file its hash). */
export function itemListBytes(list: ItemList): number {
    const hashes = list.kind === 'media' ? (list.media ?? []).filter(i => i.att && !i.sha).length * SHA_BYTES : 0;
    return hashes + new TextEncoder().encode(JSON.stringify(list, (_k, v: unknown) => (typeof v === 'string' && v.startsWith('@') ? '@' + v : v))).length;
}

/** Why a list cannot be stored: too many items, or its record too large; null = it can. */
export function itemListOver(list: ItemList): 'count' | 'size' | null {
    if (listItems(list).length > MAX_LIST_ITEMS) return 'count';
    return itemListBytes(list) > MAX_LIST_BYTES ? 'size' : null;
}

/** Two items that are one: the first stays, filled with what only the other has; both notes joined. */
function joinedItem<T extends ListItem>(first: T, other: T): T {
    const out = { ...other, ...first };
    const notes = [...new Set([first.note, other.note].filter((n): n is string => !!n?.trim()))];
    if (notes.length) out.note = notes.join(' · ');
    return out;
}

// ---------------------------------------------------------------------------
// Houses
// ---------------------------------------------------------------------------

/** One row of a list of houses: a house of the tree, or one it has no more (`house` missing). */
export interface ShownHouse {
    /** The items it stands for (houses joined by hand are one row): listItemKey of each. */
    keys: string[];
    house?: TreeHouse;
    /** "Bělokamen čp. 16": the house's own title, or the last known name. */
    name: string;
    note?: string;
}

/**
 * The houses of a list as shown: in its order, houses joined by hand once (at the first one's place, their notes joined).
 * `rows`: the research's houses (`GET /houses`), when they are known.
 */
export function shownHouses(data: StromData, list: ItemList, rows: readonly HouseKeyRow[] = [], houses: readonly TreeHouse[] = collectHouses(data)): ShownHouse[] {
    const find = houseFinder(data, rows);
    const byId = new Map(houses.map(h => [h.id, h]));
    const out: ShownHouse[] = [];
    const at = new Map<HouseId, ShownHouse>();
    for (const item of list.houses ?? []) {
        const id = find(item);
        const house = id ? byId.get(id) : undefined;
        const had = house && at.get(house.id);
        if (had) {
            had.keys.push(item.house);
            const note = joinedItem({ house: '', name: '', ...(had.note ? { note: had.note } : {}) }, item).note;
            if (note) had.note = note;
            continue;
        }
        const row: ShownHouse = {
            keys: [item.house], ...(house ? { house } : {}),
            name: house ? houseTitle(house) : item.name?.trim() || item.house.split('|').filter(Boolean).join(' '),
            ...(item.note ? { note: item.note } : {}),
        };
        if (house) at.set(house.id, row);
        out.push(row);
    }
    const sort = itemListSort(list);
    if (sort === 'name') out.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'place') {
        const town = (r: ShownHouse): string => r.house?.ref.town ?? r.name;
        out.sort((a, b) => town(a).localeCompare(town(b)) || (a.house && b.house ? compareHouses(a.house.text, b.house.text) : a.name.localeCompare(b.name)));
    }
    return out;
}

/** Which house of the tree an item is (its id among collectHouses); undefined: none. */
function houseFinder(data: StromData, rows: readonly HouseKeyRow[]): (item: ListHouseItem) => HouseId | undefined {
    const groups = houseGroups(data);
    const old = rowOfOldKey(rows);
    const byRecord = new Map(rows.filter(r => r.id).map(r => [r.id!, r]));
    return item => {
        const own = groups.get(item.house);
        if (own) return own;
        const row = old(item.house) ?? (item.id ? byRecord.get(item.id) : undefined);
        return row && groups.get(row.key);
    };
}

/** `items` with each house once by its key (the first stays, the notes joined). */
function eachHouseOnce(items: readonly ListHouseItem[]): ListHouseItem[] {
    const out = new Map<HouseId, ListHouseItem>();
    for (const item of items) {
        const had = out.get(item.house);
        out.set(item.house, had ? joinedItem(had, item) : item);
    }
    return [...out.values()];
}

/**
 * The houses of a list by the research's rows read now: a key the research changed is the house's key again, and the
 * house's record (A…) is kept with it for when the key is lost whole. The same array when nothing changes.
 */
export function refreshedHouses(data: StromData, items: ListHouseItem[], rows: readonly HouseKeyRow[], present: ReadonlySet<HouseId> = houseIdsOf(data)): ListHouseItem[] {
    if (!rows.length) return items;
    const old = rowOfOldKey(rows);
    const byKey = new Map(rows.map(r => [r.key, r]));
    const byRecord = new Map(rows.filter(r => r.id).map(r => [r.id!, r]));
    let changed = false;
    const next = items.map(item => {
        let house = item.house;
        if (!present.has(house)) {
            const row = old(house);
            const recorded = item.id ? byRecord.get(item.id) : undefined;
            if (row && present.has(row.key)) house = row.key;
            else if (recorded && present.has(recorded.key)) house = recorded.key;
        }
        const id = item.id ?? byKey.get(house)?.id;
        if (house === item.house && id === item.id) return item;
        changed = true;
        return { ...item, house, ...(id ? { id } : {}) };
    });
    return changed ? eachHouseOnce(next) : items;
}

type MovedList = { kind?: string; houses?: ListHouseItem[]; updated: string; custom?: PersonList['custom'] };

/** The house a condition of a rule of a list of houses or materials names. */
const houseNamed = (node: RuleNode): HouseId | '' =>
    (node.t === 'group' ? '' : node.c === 'hItem' ? node.p.house : node.c === 'mHouse' && node.p.by === 'house' ? node.p.house : '');

/** The houses such conditions of a rule name. */
const housesNamed = (node: RuleNode): HouseId[] => (node.t === 'group' ? node.items.flatMap(housesNamed) : [houseNamed(node)].filter(Boolean));

/** The rule with those houses where they are now; the same node when none moved. */
function ruleWithHousesMoved<N extends RuleNode>(node: N, moves: ReadonlyMap<HouseId, HouseId>, titles: ReadonlyMap<HouseId, string>): N {
    if (node.t === 'group') {
        const items = node.items.map(n => ruleWithHousesMoved(n, moves, titles));
        return items.some((n, i) => n !== node.items[i]) ? { ...node, items } : node;
    }
    const to = moves.get(houseNamed(node));
    return to ? { ...node, p: { ...node.p, house: to, houseName: titles.get(to) ?? (node.p as { houseName: string }).houseName } } as N : node;
}

/**
 * The lists after an edit that corrected a place or a number: a listed house whose every fact is now at one other house
 * is that house (houseMovesOf), and so is one a rule of a list of houses or materials names (spec 202). `updated`: the lists changed
 * get this time; without it theirs stays, as does that of an automatic list whose content only moved. The same array
 * when nothing moves.
 */
export function listsWithHousesMoved<L extends MovedList>(lists: L[] | undefined, before: StromData, after: StromData, updated?: string): L[] | undefined {
    const keys = new Set((lists ?? []).flatMap(l => [...(l.kind === 'houses' ? (l.houses ?? []).map(h => h.house) : []), ...(l.kind && l.custom ? housesNamed(l.custom.root) : [])]));
    if (!lists || !keys.size) return lists;
    const moves = houseMovesOf(before, after, keys);
    if (!moves.size) return lists;
    const titles = new Map(collectHouses(after).map(h => [h.id, houseTitle(h)]));
    return lists.map(l => {
        if (l.kind !== 'houses' && l.kind !== 'media') return l;
        const inside = l.kind === 'houses' && !!l.houses?.some(h => moves.has(h.house));
        const root = l.custom && ruleWithHousesMoved(l.custom.root, moves, titles);
        const ruled = !!root && root !== l.custom!.root;
        if (!inside && !ruled) return l;
        const houses = inside ? eachHouseOnce(l.houses!.map(h => {
            const to = moves.get(h.house);
            return to ? { ...h, house: to, name: titles.get(to) ?? h.name } : h;
        })) : l.houses;
        return {
            ...l, ...(houses ? { houses } : {}), ...(ruled ? { custom: { ...l.custom!, root } } : {}),
            ...(updated && (ruled || !l.custom?.auto) ? { updated } : {}),
        };
    });
}

/** Whether the rule itself asks for the houses' pictures (a list it leads to answers for its own rule). */
export const asksPortrait = (node: RuleNode): boolean => (node.t === 'group' ? node.items.some(asksPortrait) : node.c === 'hHas' && node.p.what === 'portrait');

/**
 * The lists after the portraits of houses were taken away: what they say of these houses' pictures (ListHouseItem.pic)
 * is no more, so a rule asking for one lets the house go, here and (by the new time) in every browser that takes the
 * list from the research. A portrait that only went to another key of its house is not taken away. The same array when
 * nothing changes.
 */
export function listsWithPortraitsGone<L extends MovedList>(lists: L[] | undefined, before: StromData['houses'], after: StromData['houses'], updated: string): L[] | undefined {
    if (!lists?.length || before === after) return lists;
    const gone = Object.keys(before ?? {}).filter(id => before![id].portrait && !after?.[id]?.portrait);
    if (!gone.length) return lists;
    const still = new Set(Object.values(after ?? {}).map(h => h.portrait));
    const off = new Set(gone.filter(id => !still.has(before![id].portrait)));
    const told = (l: L, h: ListHouseItem): boolean => off.has(h.house) && h.pic !== false && (h.pic === true || !!l.custom?.auto);
    let changed = false;
    const next = lists.map(l => {
        if (l.kind !== 'houses' || !l.houses?.some(h => told(l, h))) return l;
        changed = true;
        return { ...l, houses: l.houses.map(h => (told(l, h) ? { ...h, pic: false } : h)), updated };
    });
    return changed ? next : lists;
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** A file of the tree or of the research, as a list finds it. */
export interface ItemFile {
    /** SHA-256 of the original, when known. */
    sha?: string;
    /** SHA-256 of the working copy (what an item has until the original is known). */
    work?: string;
    att?: string;
    file?: string;
    name?: string;
    /** What it is ordered by (an ISO-like text); none goes last. */
    date?: string;
    /** Hidden in the research: neither shown nor counted, its item stays. */
    hidden?: boolean;
}

export interface ShownFile<F extends ItemFile> { key: string; file: F; name: string; note?: string }

/** Finds an item's file among `files`: by the hash (the original's before a working copy's), the attachment, the number. */
export function fileFinder<F extends ItemFile>(files: readonly F[]): (item: ListFileItem) => F | undefined {
    const maps = (['sha', 'work', 'att', 'file'] as const).map(k => {
        const m = new Map<string, F>();
        for (const f of files) if (f[k] && !m.has(f[k]!)) m.set(f[k]!, f);
        return m;
    });
    const [bySha, byWork, byAtt, byFile] = maps as [Map<string, F>, Map<string, F>, Map<string, F>, Map<string, F>];
    return item => (item.sha && (bySha.get(item.sha) ?? byWork.get(item.sha))) || (item.att && byAtt.get(item.att)) || (item.file && byFile.get(item.file)) || undefined;
}

/** The files of a list as shown, in its order: one deleted or hidden is left out, the same file once. */
export function shownFiles<F extends ItemFile>(list: ItemList, files: readonly F[]): ShownFile<F>[] {
    const find = fileFinder(files);
    const seen = new Set<F>();
    const out: ShownFile<F>[] = [];
    for (const item of list.media ?? []) {
        const file = find(item);
        if (!file || file.hidden || seen.has(file)) continue;
        seen.add(file);
        out.push({ key: listItemKey(item), file, name: file.name?.trim() || item.name?.trim() || '', ...(item.note ? { note: item.note } : {}) });
    }
    const sort = itemListSort(list);
    if (sort === 'name') out.sort((a, b) => a.name.localeCompare(b.name));
    if (sort === 'date') out.sort((a, b) => (a.file.date && b.file.date ? a.file.date.localeCompare(b.file.date) : a.file.date ? -1 : b.file.date ? 1 : 0));
    return out;
}

/**
 * The files of a list by what is known of them now: the original's hash instead of a working copy's (or of an earlier
 * one under the same number), the attachment and the research's number filled in. The same array when nothing changes.
 */
export function refreshedFiles(items: ListFileItem[], files: readonly ItemFile[]): ListFileItem[] {
    if (!files.length) return items;
    const find = fileFinder(files);
    const atts = new Set(files.map(f => f.att));
    let changed = false;
    const next = items.map(item => {
        const f = find(item);
        const sha = f?.sha ?? item.sha, att = item.att && (!f?.att || atts.has(item.att)) ? item.att : f?.att, file = item.file ?? f?.file;
        if (!f || (sha === item.sha && att === item.att && file === item.file)) return item;
        changed = true;
        return { ...item, ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}) };
    });
    if (!changed) return items;
    return eachFileOnce(next);
}

/** The files the conditions "A particular file" of a rule name. */
const filesNamed = (node: RuleNode): ListFileItem[] => (node.t === 'group' ? node.items.flatMap(filesNamed) : node.c === 'mItem' ? [node.p] : []);

/** The rule with each such file as `change` gives it; the same node when it gives the same ones. */
export function ruleWithFiles<N extends RuleNode>(node: N, change: <I extends ListFileItem>(item: I) => I): N {
    if (node.t === 'group') {
        const items = node.items.map(n => ruleWithFiles(n, change));
        return items.some((n, i) => n !== node.items[i]) ? { ...node, items } : node;
    }
    if (node.c !== 'mItem') return node;
    const p = change(node.p);
    return p === node.p ? node : { ...node, p };
}

type MediaOf = Readonly<Record<string, Attachment>> | undefined;
const originalShaOf = (a: Attachment | undefined): string | undefined => a?.original?.sha256?.toLowerCase() || undefined;

/** The items with the hash of their file, for a file that goes elsewhere: the original's as known now, else the working copy's (`shaOf`). */
export function filesWithSha(items: readonly ListFileItem[], media: MediaOf, shaOf: (a: Attachment) => string | undefined): ListFileItem[] {
    return items.map(item => {
        const a = item.att ? media?.[item.att] : undefined;
        const sha = a && (originalShaOf(a) ?? item.sha ?? shaOf(a));
        return sha && sha !== item.sha ? { ...item, sha } : item;
    });
}

/**
 * The lists after the tree's files changed (a version of the research read: its files have new ids; a file replaced,
 * two joined): an item whose attachment is gone goes to the same file as it is now, by its hash or by what the
 * attachment was before; one whose original became known, or was replaced, takes the new hash. `whole`: a version from
 * elsewhere, every item is looked at; one with no hash whose attachment is gone stays as it is, never another file of
 * its name. The file a rule of a list of materials names ("A particular file", spec 202) goes the same way. `updated`:
 * a list whose hash a change of the user's replaced gets this time; an automatic one only when its rule named the file.
 * The same array when nothing changes.
 */
export function listsWithFilesMoved<L extends { kind?: string; media?: ListFileItem[]; updated: string; custom?: PersonList['custom'] }>(
    lists: L[] | undefined, before: MediaOf, after: MediaOf, shaOf: (dataUrl: string) => string | undefined,
    opts: { whole?: boolean; updated?: string } = {}): L[] | undefined {
    const named = (l: L): boolean => l.kind === 'media' && !!l.custom && filesNamed(l.custom.root).length > 0;
    if (!lists?.some(l => l.kind === 'media' && (l.media?.length || named(l)))) return lists;
    const work = (a: Attachment | undefined): string | undefined => (a?.dataUrl && !a.originalOnly ? shaOf(a.dataUrl) : undefined);
    const files = Object.values(after ?? {});
    let byOriginal: Map<string, Attachment> | null = null, byWork: Map<string, Attachment> | null = null;
    const mapOf = (keyOf: (a: Attachment) => string | undefined): Map<string, Attachment> => {
        const m = new Map<string, Attachment>();
        for (const a of files) { const k = keyOf(a); if (k && !m.has(k)) m.set(k, a); }
        return m;
    };
    const bySha = (sha: string | undefined): Attachment | undefined => (!sha ? undefined
        : (byOriginal ??= mapOf(originalShaOf)).get(sha) ?? (byWork ??= mapOf(a => (originalShaOf(a) ? undefined : work(a)))).get(sha));
    let any = false;
    const next = lists.map(l => {
        if (l.kind !== 'media' || (!l.media?.length && !named(l))) return l;
        let changed = false, replaced = false;
        const move = <I extends ListFileItem>(item: I): I => {
            const was = item.att ? before?.[item.att] : undefined;
            const here = item.att ? after?.[item.att] : undefined;
            if (here) {
                // A step that did not touch the file leaves its item alone.
                if (!opts.whole && was?.dataUrl === here.dataUrl && originalShaOf(was) === originalShaOf(here)) return item;
                let sha = originalShaOf(here) ?? item.sha;
                // Its content replaced, the new original not known: the hash of the old one says nothing any more.
                if (was && item.sha && !originalShaOf(here) && was.dataUrl !== here.dataUrl && [originalShaOf(was), work(was)].includes(item.sha)) sha = work(here) ?? item.sha;
                if (sha === item.sha) return item;
                changed = true;
                if (item.sha) replaced = true;
                return { ...item, sha: sha! };
            }
            if (!opts.whole && !was) return item;
            const to = bySha(item.sha) ?? bySha(originalShaOf(was)) ?? bySha(work(was));
            if (!to || (!item.att && item.sha)) return item;
            changed = true;
            const sha = originalShaOf(to) ?? item.sha ?? work(to);
            return { ...item, att: to.id, ...(sha ? { sha } : {}) };
        };
        const moved = l.media?.map(move);
        const inside = changed;
        if (l.custom?.auto) replaced = false;
        const root = l.custom && ruleWithFiles(l.custom.root, move);
        if (!inside && root === l.custom?.root) return l;
        any = true;
        return {
            ...l, ...(inside ? { media: eachFileOnce(moved!) } : {}), ...(root && root !== l.custom!.root ? { custom: { ...l.custom!, root } } : {}),
            ...(replaced && opts.updated ? { updated: opts.updated } : {}),
        };
    });
    return any ? next : lists;
}

/** Each file once: a second item of it joined to the first. */
export function eachFileOnce(items: readonly ListFileItem[]): ListFileItem[] {
    const out: ListFileItem[] = [];
    for (const item of items) {
        const at = out.findIndex(x => sameFile(x, item));
        if (at < 0) out.push(item); else out[at] = joinedItem(out[at]!, item);
    }
    return out;
}

/** Two items of one file: by the first of its keys that both have. */
export function sameFile(a: ListFileItem, b: ListFileItem): boolean {
    const key = FILE_KEYS.find(k => !!a[k] && !!b[k]);
    return !!key && a[key] === b[key];
}

// ---------------------------------------------------------------------------
// Changes
// ---------------------------------------------------------------------------

/** An item as the app writes it: its name and note cleaned; null without a key. */
export function cleanListItem(kind: ItemListKind, item: ListItem): ListItem | null {
    const note = cleanNote(item.note, ALERT_PERSON_NOTE_MAX);
    const name = typeof item.name === 'string' ? clipGraphemes(item.name.replace(/\s+/g, ' ').trim(), ITEM_NAME_MAX) : '';
    const copy: ListItem = { ...item };
    if (note) copy.note = note; else delete copy.note;
    if (kind === 'houses') return 'house' in copy && copy.house ? { ...copy, name } : null;
    if ('house' in copy || !listItemKey(copy)) return null;
    if (name) copy.name = name; else delete copy.name;
    if (copy.sha) copy.sha = copy.sha.toLowerCase();
    return copy;
}

/** The list with `items` at its end: those it has already (a house joined to one of it too) are not added twice. */
export function withItemsAdded(data: StromData, list: ItemList, items: readonly ListItem[]): { list: ItemList; added: number; already: number } {
    const out: ListItem[] = [...listItems(list)];
    const groups = list.kind === 'houses' ? houseGroups(data) : null;
    const root = (id: HouseId): HouseId => groups?.get(id) ?? id;
    const houses = new Set(list.kind === 'houses' ? (list.houses ?? []).map(h => root(h.house)) : []);
    const known: Record<(typeof FILE_KEYS)[number], Map<string, ListFileItem[]>> = { sha: new Map(), att: new Map(), file: new Map() };
    const learn = (f: ListFileItem): void => {
        for (const k of FILE_KEYS) if (f[k]) known[k].set(f[k]!, [...(known[k].get(f[k]!) ?? []), f]);
    };
    if (list.kind === 'media') for (const f of list.media ?? []) learn(f);
    let added = 0, already = 0;
    for (const raw of items) {
        const item = cleanListItem(list.kind, raw);
        if (!item) continue;
        if ('house' in item) {
            const id = root(item.house);
            if (houses.has(id)) { already++; continue; }
            houses.add(id);
        } else {
            if (FILE_KEYS.some(k => !!item[k] && known[k].get(item[k]!)?.some(x => sameFile(x, item)))) { already++; continue; }
            learn(item);
        }
        out.push(item);
        added++;
    }
    return { list: added ? withListItems(list, out) : list, added, already };
}

/** A house as an item of a list. */
export function houseItem(house: TreeHouse): ListHouseItem {
    return { house: house.id, name: houseTitle(house) };
}

/** The keys (listItemKey) `item` has in the list: a house joined to a listed one too; [] = the list has not got it. */
export function itemKeysIn(data: StromData, list: ItemList, item: ListItem): string[] {
    if ('house' in item) {
        const groups = houseGroups(data);
        const root = (id: HouseId): HouseId => groups.get(id) ?? id;
        const own = root(item.house);
        return (list.houses ?? []).filter(h => root(h.house) === own).map(listItemKey);
    }
    const clean = cleanListItem('media', item) as ListFileItem | null;
    return clean ? (list.media ?? []).filter(m => sameFile(m, clean)).map(listItemKey) : [];
}

/** The list without the items of these keys. */
export function withItemsRemoved(list: ItemList, keys: readonly string[]): ItemList {
    const gone = new Set(keys);
    const kept = listItems(list).filter(i => !gone.has(listItemKey(i)));
    return kept.length === listItems(list).length ? list : withListItems(list, kept);
}

/**
 * The list in a manual order: the items of `keys` (those shown) in the order given, at the places they hold together; an
 * item not named (a hidden file) stays where it is.
 */
export function withItemsOrdered(list: ItemList, keys: readonly string[]): ItemList {
    const items = listItems(list);
    const byKey = new Map(items.map(i => [listItemKey(i), i]));
    const order = [...new Set(keys)].filter(k => byKey.has(k));
    const named = new Set(order);
    let at = 0;
    const next = items.map(i => (named.has(listItemKey(i)) ? byKey.get(order[at++]!)! : i));
    if (itemListSort(list) === 'manual' && next.every((x, i) => x === items[i])) return list;
    return { ...withListItems(list, next), sort: 'manual' };
}

/** The list with a note on one row (`keys`: its items; houses joined by hand keep it on the first, no other note stays). */
export function withItemNote(list: ItemList, keys: readonly string[], text: string): ItemList {
    const note = cleanNote(text, ALERT_PERSON_NOTE_MAX);
    const row = new Set(keys);
    let first = true, changed = false;
    const next = listItems(list).map(i => {
        if (!row.has(listItemKey(i))) return i;
        const own = first ? note : undefined;
        first = false;
        if (own === i.note) return i;
        changed = true;
        const { note: _was, ...rest } = i;
        return (own ? { ...rest, note: own } : rest) as ListItem;
    });
    return changed ? withListItems(list, next) : list;
}

/**
 * The list for a part of the tree (a subtree): its houses and files only, null when none is left
 * (an automatic list stays, its rule works on what the part has; `keepEmpty`: a rule leads to the list). A house is the
 * part's when a fact of it (or of one joined to it) is there, a file when an attachment of the part is it; `shaOf`:
 * the hash of a working copy, asked only for the attachments whose original is not known, when the list has a file not found without it.
 */
export function itemListWithin(whole: StromData, part: StromData, list: ItemList, shaOf: (dataUrl: string) => string | undefined, keepEmpty = false): ItemList | null {
    const stays = keepEmpty || listIsAuto(list);
    if (list.kind === 'houses') {
        const here = houseIdsOf(part);
        const groups = houseGroups(whole);
        const joined = new Map<HouseId, HouseId>();
        for (const id of here) {
            const root = groups.get(id);
            if (root && !joined.has(root)) joined.set(root, id);
        }
        const houses = eachHouseOnce((list.houses ?? []).flatMap(h => {
            const root = groups.get(h.house);
            const id = here.has(h.house) ? h.house : root && joined.get(root);
            return id ? [{ ...h, house: id }] : [];
        }));
        return houses.length || stays ? structuredClone(withListItems(list, houses)) : null;
    }
    const files = Object.values(part.media ?? {}).map((a): ItemFile => {
        const sha = a.original?.sha256?.toLowerCase();
        return { att: a.id, ...(sha ? { sha } : {}) };
    });
    const find = fileFinder(files);
    const items = list.media ?? [];
    const works = new Set<string>();
    if (items.some(m => m.sha && !find(m))) {
        for (const a of Object.values(part.media ?? {})) {
            const work = !a.original?.sha256 && a.dataUrl ? shaOf(a.dataUrl) : undefined;
            if (work) works.add(work);
        }
    }
    const media = items.filter(m => !!find(m) || (!!m.sha && works.has(m.sha)));
    return media.length || stays ? structuredClone(withListItems(list, media)) : null;
}
