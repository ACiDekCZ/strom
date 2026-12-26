/**
 * The conditions of the rules of automatic lists of materials (spec 202), beside those of houses in item-list-rules.ts,
 * which works out the groups, the lists and their stored content for both kinds. A condition gives files, by their id in
 * `MediaFacts`; hidden files are in no automatic list.
 *
 * The files come from `setMediaFilesSource`, metadata only: working a rule out never reads an image. While they are not
 * known (a tree with a research whose materials were not read yet, view mode, data that is not the open tree's), nothing
 * is worked out: the list keeps and shows its last content.
 */

import type { HouseId, ListFileItem, MediaCondName, MediaKindName, Person, PersonId, RuleCond, RuleNode, StromData } from './types.js';
import type { LineageIndex } from './lineage.js';
import { houseGroupIds } from './houses-view.js';
import { houseTitle } from './houses.js';
import { fileFinder, itemListBytes, MAX_LIST_BYTES, MAX_LIST_ITEMS, sameFile, type ItemFile } from './item-lists.js';
import { isItemList, type ItemList } from './list-kinds.js';
import { houseIdsOfList, houseListOf, peopleCond, peopleName } from './item-list-rules.js';
import { queryWords, textHasWords } from './material-words.js';
import { isMediaCondName } from './person-lists-data.js';
import type { ListEnv } from './person-lists.js';
import {
    condSet, gone, housesOf, periodIsRight, periodStart, periodText, ruleHouseOf, spanInside, yearSpan, yearsAreRight, yearsText, type EvalState, type MissingRef, type RuleNeed,
} from './person-list-rules.js';
import { strings } from './strings.js';

/** A condition of a rule of a list of materials. */
export type MediaCond = Extract<RuleCond, { c: MediaCondName }>;

export function isMediaCond(cond: RuleCond): cond is MediaCond {
    return isMediaCondName(cond.c);
}

// ---------------------------------------------------------------------------
// The files
// ---------------------------------------------------------------------------

/** A file as the conditions see it (src/item-list-media-files.ts makes it of an item of the Materials window). */
export interface RuleFile extends ItemFile {
    /** What names it among the files. */
    id: string;
    name: string;
    /** What a search of the Materials window looks in (materialSearchText). */
    text: string;
    /** Its date as the app writes dates. */
    flex?: string;
    /** Its people (directly, from sorting, through the batch), as MediaFacts.personKey names them. */
    people: readonly string[];
    /** The people it is at in the tree: how one the research does not know yet is found. */
    inTree: readonly PersonId[];
    noPerson: boolean;
    /** The research's keys of the houses it is material of. */
    houses: readonly string[];
    kind: MediaKindName;
    batch?: string;
    /** When it came. */
    at?: string;
}

/** Every file of a tree and its research; `key` changes only with what is told of them. */
export interface MediaFacts {
    key: string;
    files: readonly RuleFile[];
    /** The names of the research's batches. */
    batches: ReadonlyMap<string, string>;
    /** The research's key of a house of the tree, where it is another than the tree's; null: needed and not known now. */
    houseKeys: ReadonlyMap<HouseId, string> | null;
    /** How `people` name a person; null: the research does not know them. */
    personKey: (person: Person) => string | null;
}

let source: ((data: StromData) => MediaFacts | null) | null = null;

/** Who tells the files of a tree (null: not known now). */
export function setMediaFilesSource(next: ((data: StromData) => MediaFacts | null) | null): void {
    source = next;
}

export function mediaFactsNow(data: StromData): MediaFacts | null {
    return source?.(data) ?? null;
}

/** Whether a rule asks for the files at all. */
export function asksMedia(node: RuleNode): boolean {
    return node.t === 'group' ? node.items.some(asksMedia) : isMediaCond(node);
}

/** Whether what the rule asks of the files is known now: the files, and beside "of a house" the research's keys of houses. */
export function mediaRuleKnown(data: StromData, node: RuleNode): boolean {
    if (!asksMedia(node)) return true;
    const facts = mediaFactsNow(data);
    const asksHouses = (n: RuleNode): boolean => (n.t === 'group' ? n.items.some(asksHouses) : n.c === 'mHouse' && n.p.by !== 'any');
    return !!facts && (!!facts.houseKeys || !asksHouses(node));
}

type Files = readonly RuleFile[];
const finders = new WeakMap<Files, { any: (item: ListFileItem) => RuleFile | undefined; shown: (item: ListFileItem) => RuleFile | undefined }>();

/** Finds the file of an item: among all, or among those not hidden. */
function findersOf(files: Files): { any: (item: ListFileItem) => RuleFile | undefined; shown: (item: ListFileItem) => RuleFile | undefined } {
    let hit = finders.get(files);
    if (!hit) finders.set(files, hit = { any: fileFinder(files), shown: fileFinder(files.filter(f => !f.hidden)) });
    return hit;
}

/** The file of an item (a hidden one too); undefined: not among them, or the files are not known now. */
export function mediaFileOf(data: StromData, item: ListFileItem): RuleFile | undefined {
    const facts = mediaFactsNow(data);
    return facts ? findersOf(facts.files).any(item) : undefined;
}

// ---------------------------------------------------------------------------
// One condition
// ---------------------------------------------------------------------------

/** itemCondNeed of a condition about files. */
export function mediaCondNeed(cond: MediaCond): RuleNeed | null {
    switch (cond.c) {
        case 'mPeople': {
            const p = cond.p;
            return (p.by === 'rod' ? p.rodIds.length : p.by === 'line' ? p.directionId : p.by === 'list' ? p.listId : p.personId) ? null : p.by;
        }
        case 'mNoPerson': return null;
        case 'mHouse': return cond.p.by === 'house' && !cond.p.house ? 'house' : cond.p.by === 'list' && !cond.p.listId ? 'list' : null;
        case 'mKind': return cond.p.kinds.length ? null : 'kind';
        case 'mBatch': return cond.p.batch ? null : 'batch';
        case 'mYears': return yearsAreRight(cond.p) ? null : 'years';
        case 'mAdded': return periodIsRight(cond.p) ? null : 'period';
        case 'mItem': return cond.p.sha || cond.p.att || cond.p.file ? null : 'file';
        case 'mList': return cond.p.listId ? null : 'list';
        case 'mText': return cond.p.query.trim() ? null : 'text';
    }
}

/** The list of materials a condition names, or undefined. */
export function mediaListOf(data: StromData, id: string): ItemList | undefined {
    return (data.personLists ?? []).filter(isItemList).find(l => l.kind === 'media' && l.id === id);
}

/** itemCondMissing of a condition about files; a batch or a file is missed only while the files are known. */
export function mediaCondMissing(index: LineageIndex, cond: MediaCond, missingOf: (cond: RuleCond) => Omit<MissingRef, 'path'> | null): Omit<MissingRef, 'path'> | null {
    const data = index.data;
    switch (cond.c) {
        case 'mPeople': {
            const p = cond.p;
            if (p.by === 'person') return p.personId && !data.persons[p.personId] ? { kind: 'person', name: p.personName || '?' } : null;
            return missingOf(peopleCond(p)!);
        }
        case 'mHouse': {
            const p = cond.p;
            if (p.by === 'house') return p.house && !ruleHouseOf(index, p.house) ? { kind: 'house', name: p.houseName || p.house } : null;
            return p.by === 'list' && p.listId && !houseListOf(data, p.listId) ? { kind: 'list', name: p.listName || '?' } : null;
        }
        case 'mBatch': {
            const facts = cond.p.batch ? mediaFactsNow(data) : null;
            return facts && !facts.batches.has(cond.p.batch) ? { kind: 'batch', name: cond.p.batchName || cond.p.batch } : null;
        }
        case 'mItem': {
            const facts = mediaFactsNow(data);
            return facts && !mediaCondNeed(cond) && !findersOf(facts.files).any(cond.p) ? { kind: 'file', name: cond.p.name || '?' } : null;
        }
        case 'mList': return cond.p.listId && !mediaListOf(data, cond.p.listId) ? { kind: 'list', name: cond.p.listName || '?' } : null;
        default: return null;
    }
}

/** The files of a complete condition whose references are in the tree; `idsOfList`: what is in another list of materials. */
export function mediaSet(index: LineageIndex, cond: MediaCond, env: ListEnv, st: EvalState, idsOfList: (list: ItemList) => ReadonlySet<string>): Set<string> {
    const data = index.data;
    const facts = mediaFactsNow(data);
    if (!facts) return new Set();
    const where = (test: (f: RuleFile) => boolean): Set<string> => new Set(facts.files.filter(f => !f.hidden && test(f)).map(f => f.id));
    switch (cond.c) {
        case 'mPeople': {
            const p = cond.p;
            const people = p.by === 'person' ? (data.persons[p.personId]?.isPlaceholder ? [] : [p.personId]) : condSet(index, peopleCond(p)!, env, st);
            const keys = new Set<string>(), unknown = new Set<PersonId>();
            for (const id of people) {
                const key = facts.personKey(data.persons[id]);
                if (key) keys.add(key); else unknown.add(id);
            }
            return where(f => f.people.some(k => keys.has(k)) || f.inTree.some(id => unknown.has(id)));
        }
        case 'mNoPerson': return where(f => f.noPerson);
        case 'mHouse': {
            const p = cond.p;
            if (p.by === 'any') return where(f => f.houses.length > 0);
            const { byId } = housesOf(index);
            const own = p.by === 'house' ? ruleHouseOf(index, p.house) : null;
            const houses = own ? [own] : p.by === 'list' ? [...houseIdsOfList(index, houseListOf(data, p.listId)!, env, st)].flatMap(id => byId.get(id) ?? []) : [];
            const keys = new Set<string>();
            for (const h of houses) {
                for (const id of houseGroupIds(h)) keys.add(id);
                const row = facts.houseKeys?.get(h.id);
                if (row) keys.add(row);
            }
            return where(f => f.houses.some(k => keys.has(k)));
        }
        case 'mKind': return where(f => cond.p.kinds.includes(f.kind));
        case 'mBatch': return where(f => f.batch === cond.p.batch);
        case 'mYears': return where(f => spanInside(yearSpan(f.flex), cond.p));
        case 'mAdded': {
            const from = periodStart(cond.p, env.now ?? Date.now());
            return Number.isFinite(from) ? where(f => !!f.at && Date.parse(f.at) >= from) : new Set();
        }
        case 'mItem': {
            const file = findersOf(facts.files).shown(cond.p);
            return new Set(file ? [file.id] : []);
        }
        case 'mList': return new Set(idsOfList(mediaListOf(data, cond.p.listId)!));
        case 'mText': {
            const words = queryWords(cond.p.query);
            return where(f => textHasWords(f, () => f.text, words));
        }
    }
}

// ---------------------------------------------------------------------------
// The content of a list
// ---------------------------------------------------------------------------

/** The files the stored items of a list are now, hidden ones left out. */
export function storedMediaIds(data: StromData, list: ItemList): Set<string> {
    const facts = mediaFactsNow(data);
    if (!facts) return new Set();
    const { shown } = findersOf(facts.files);
    return new Set((list.media ?? []).flatMap(i => shown(i)?.id ?? []));
}

/** Of these files each once: two with the same content are one row of a list. */
export function eachMediaOnce(data: StromData, ids: ReadonlySet<string>): Set<string> {
    const facts = ids.size ? mediaFactsNow(data) : null;
    if (!facts) return new Set();
    const shas = new Set<string>(), out = new Set<string>();
    for (const f of facts.files) {
        if (!ids.has(f.id) || (f.sha && shas.has(f.sha))) continue;
        if (f.sha) shas.add(f.sha);
        out.add(f.id);
    }
    return out;
}

const text = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The files as the items of a list, as one put there by hand (materialListItem): by date (none last), name, then their own number. */
export function mediaItemsOf(data: StromData, ids: ReadonlySet<string>): ListFileItem[] {
    const facts = mediaFactsNow(data);
    if (!facts) return [];
    const once = eachMediaOnce(data, ids);
    return facts.files.filter(f => once.has(f.id))
        .sort((a, b) => (a.date && b.date ? text(a.date, b.date) : a.date ? -1 : b.date ? 1 : 0) || text(a.name, b.name) || text(a.id, b.id))
        .map(({ sha, att, file, name }) => ({ ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}), ...(name ? { name } : {}) }));
}

/** Finds the item of `items` that is the same file as another item. */
export function sameFileFinder(items: readonly ListFileItem[]): (item: ListFileItem) => ListFileItem | undefined {
    const keys = ['sha', 'att', 'file'] as const;
    const maps = keys.map(k => new Map(items.flatMap(i => (i[k] ? [[i[k]!, i] as const] : [])).reverse()));
    return item => {
        for (let n = 0; n < keys.length; n++) {
            const had = item[keys[n]] ? maps[n].get(item[keys[n]]!) : undefined;
            if (had && sameFile(had, item)) return had;
        }
        return undefined;
    };
}

/**
 * The stored content of an automatic list brought up to `now`, or null when it holds the same files: a hash filled in
 * since, another name or date is no other content, so the list is not written for it. An item that stays keeps the hash
 * it had (a working copy's, until the original's is known).
 */
export function mediaSnapshot(stored: readonly ListFileItem[], now: readonly ListFileItem[]): ListFileItem[] | null {
    const find = sameFileFinder(stored);
    const pairs = now.map(item => ({ item, had: find(item) }));
    if (now.length === stored.length && new Set(pairs.map(p => p.had)).size === stored.length && pairs.every(p => p.had)) return null;
    return pairs.map(({ item, had }) => (had?.sha && !item.sha ? { sha: had.sha, ...item } : item));
}

/** As many files of the list as its record may hold. */
export function fittingMedia(list: ItemList): ListFileItem[] {
    let media = (list.media ?? []).slice(0, MAX_LIST_ITEMS);
    while (media.length && itemListBytes({ ...list, media }) > MAX_LIST_BYTES) media = media.slice(0, Math.floor(media.length * 0.9));
    return media;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** The name of a kind of material, as the filter of the Materials window says it. */
export function mediaKindName(kind: MediaKindName): string {
    const m = strings.materials;
    return kind === 'none' ? m.kindNone : kind === 'tree' ? m.kindTrees : m.kind[kind] ?? kind;
}

/** itemCondLabel of a condition about files. */
export function mediaCondLabel(cond: MediaCond, index: LineageIndex | undefined, missing: boolean): string {
    const t = strings.lists.rules;
    const say = t.m.say;
    const data = index?.data;
    const not = !!cond.not;
    switch (cond.c) {
        case 'mPeople': return say.people(cond.p.by, gone(peopleName(cond.p, index), missing), not);
        case 'mNoPerson': return say.noPerson(not);
        case 'mHouse': {
            const p = cond.p;
            if (p.by === 'any') return say.house('any', '', not);
            if (p.by === 'list') return say.house('list', gone((data && houseListOf(data, p.listId)?.name) || p.listName || '?', missing), not);
            const house = index ? ruleHouseOf(index, p.house) : null;
            return say.house('house', gone(house ? houseTitle(house) : p.houseName || p.house, missing), not);
        }
        case 'mKind': return say.kind(cond.p.kinds.map(mediaKindName).join(', '), not);
        case 'mBatch': return say.batch(gone((data && mediaFactsNow(data)?.batches.get(cond.p.batch)) || cond.p.batchName || cond.p.batch, missing), not);
        case 'mYears': return say.years(yearsText(cond.p), not);
        case 'mAdded': return say.added(periodText(cond.p), not);
        case 'mItem': {
            const facts = data ? mediaFactsNow(data) : null;
            return gone((facts && findersOf(facts.files).any(cond.p)?.name) || cond.p.name || '?', missing);
        }
        case 'mList': return t.say.list(gone((data && mediaListOf(data, cond.p.listId)?.name) || cond.p.listName || '?', missing));
        case 'mText': return say.text(cond.p.query.trim());
    }
}
