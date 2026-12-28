/**
 * Automatic lists of houses and of materials (spec 202): their rules worked out over the tree, without the UI. The
 * conditions about houses are here, those about files in item-list-rules-media.ts; groups, lists and what is stored of
 * them are here for both. The
 * rule is the same tree of groups as a list of people has (person-list-rules.ts: "all" / "any", "except"); only the
 * conditions are of their own (HouseCondName, MediaCondName), a condition gives houses (HouseId) or files, and one kind's
 * condition is never in the other kind's rule. Lists of people and of houses may lead to each other ("houses of the
 * people in a list", "lived in a house of a list"), so a loop is followed over every kind.
 *
 * What only the research knows of a house (its story, its history, its point, its name, its picture) comes from
 * `setHouseFactsSource`. While it is not known (the research is off, the read-only view), a rule asking for it cannot be
 * worked out: the list keeps and shows its last content, nothing is guessed. In a tree without a research the points,
 * names and pictures are the tree's own (NO_HOUSE_RESEARCH); a story or a history is not known there.
 */

import type { CustomRule, HouseId, HouseUserData, ItemPeople, ListFileItem, ListHouseItem, PersonId, PersonList, RuleCond, RuleGroup, RuleNode, RuleYears, StromData } from './types.js';
import type { LineageIndex } from './lineage.js';
import { foldSearch } from './history-manage.js';
import { houseGroupIds } from './houses-view.js';
import { hasHousePortrait, houseTitle, livedAtHouse, type TreeHouse } from './houses.js';
import { MAX_LIST_BYTES, MAX_LIST_ITEMS, asksPortrait, itemListBytes, listItemKey, type ListItem } from './item-lists.js';
import {
    asksMedia, eachMediaOnce, fittingMedia, isMediaCond, mediaCondLabel, mediaCondMissing, mediaCondNeed, mediaFactsNow, mediaItemsOf, mediaRuleKnown, mediaSet,
    mediaSnapshot, sameFileFinder, storedMediaIds, type MediaCond,
} from './item-list-rules-media.js';
import { AUTO_ITEM_SORT, isItemList, type ItemList } from './list-kinds.js';
import { geoOfKey } from './live-follow-map.js';
import { mapHouseLocation } from './map-houses.js';
import { rodLabels, type RodId } from './lineage.js';
import { shownName } from './person-name.js';
import { strings } from './strings.js';
import { isHouseCondName, listIsAuto } from './person-lists-data.js';
import { listPersonIds, researchLinesOfIndex, ruleCacheOf, type ListEnv } from './person-lists.js';
import {
    NEAR_MAX_KM, combineGroup, condMissing, condSet, countRule, gone, haversineKm, houseKeysNear, housesOf, linkedLists, linkedListsKey, placeInTree, ruleHouseOf, ruleLabel,
    yearsAreGiven, yearsAreRight, yearsText, type EvalState, type MissingRef, type RuleCounts, type RuleNeed,
} from './person-list-rules.js';

/** A condition of a rule of a list of houses. */
export type HouseCond = Extract<RuleCond, { c: import('./types.js').HouseCondName }>;

/** A condition of a rule of a list of houses or of materials. */
export function isItemCond(cond: RuleCond): cond is HouseCond | MediaCond {
    return isHouseCondName(cond.c) || isMediaCond(cond);
}

// ---------------------------------------------------------------------------
// What the research knows of the houses
// ---------------------------------------------------------------------------

/** What the research knows of the tree's houses, by their key; `key` changes with it. A part missing or null is not known (now). */
export interface HouseFacts {
    key: string;
    /** The houses it has a story of. */
    story?: ReadonlySet<HouseId> | null;
    /** The houses it has a history of. */
    research?: ReadonlySet<HouseId> | null;
    /** The houses it placed on the map. */
    located?: ReadonlySet<HouseId> | null;
    /** Its points of the houses without a person's; null also while some are still on their way. */
    points?: ReadonlyMap<HouseId, { lat: number; lon: number }> | null;
    /** The houses it has a name of. */
    named?: ReadonlySet<HouseId> | null;
    /** The houses it keeps a picture of. */
    pictured?: ReadonlySet<HouseId> | null;
}
type HouseFact = Exclude<keyof HouseFacts, 'key'>;

/** The facts of a tree without a research: no point, name or picture but the tree's own. */
export const NO_HOUSE_RESEARCH: HouseFacts = { key: '', story: null, research: null, located: new Set(), points: new Map(), named: new Set(), pictured: new Set() };

let factsSource: ((data: StromData) => HouseFacts | null) | null = null;
let factsWanted: ((data: StromData, points: boolean) => void) | null = null;

/**
 * Who tells what the research knows of a tree's houses (null: not known now), and who is told that a rule needs the
 * points, names or pictures not read yet (`points`: the houses' own results, not only their list).
 */
export function setHouseFactsSource(source: ((data: StromData) => HouseFacts | null) | null, wanted: ((data: StromData, points: boolean) => void) | null = null): void {
    factsSource = source;
    factsWanted = wanted;
}

export function houseFactsOf(data: StromData): HouseFacts | null {
    return factsSource ? factsSource(data) : NO_HOUSE_RESEARCH;
}

/** What of the houses the research knows does the rule ask for. */
function askedOfResearch(data: StromData, node: RuleNode): HouseFact[] {
    if (node.t === 'group') return node.items.flatMap(n => askedOfResearch(data, n));
    if (node.c === 'hNear') return node.p.km > 0 && geoOfKey(data, node.p.placeKey) ? ['points'] : [];
    if (node.c !== 'hHas') return [];
    switch (node.p.what) {
        case 'story': case 'research': return [node.p.what];
        case 'location': return ['located'];
        case 'name': return ['named'];
        case 'portrait': return ['pictured'];
    }
}

/** Whether the rule can be worked out now (its houses' facts, or the files, are known). */
export function itemRuleKnown(index: LineageIndex, custom: CustomRule | RuleGroup): boolean {
    const root = 'root' in custom ? custom.root : custom;
    if (!mediaRuleKnown(index.data, root)) return false;
    const asked = askedOfResearch(index.data, root);
    if (!asked.length) return true;
    const facts = houseFactsOf(index.data);
    const missing = asked.filter(what => !facts?.[what]);
    if (missing.some(what => what !== 'story' && what !== 'research')) factsWanted?.(index.data, missing.some(what => what === 'points' || what === 'located'));
    return !missing.length;
}

// ---------------------------------------------------------------------------
// One condition
// ---------------------------------------------------------------------------

/** What is missing for the condition to be complete, or null (as condNeed for people). */
export function itemCondNeed(cond: HouseCond | MediaCond): RuleNeed | null {
    if (isMediaCond(cond)) return mediaCondNeed(cond);
    const years = (y: RuleYears | undefined): RuleNeed | null => !y || yearsAreRight(y) ? null : 'years';
    switch (cond.c) {
        case 'hPeople': {
            const p = cond.p;
            if (p.by === 'rod' ? !p.rodIds.length : p.by === 'line' ? !p.directionId : p.by === 'list' ? !p.listId : !p.personId) return p.by;
            if (p.min !== undefined && (!Number.isInteger(p.min) || p.min < 1)) return 'number';
            return years(p.years);
        }
        case 'hMarriedIn': return years(cond.p.years);
        case 'hHas': case 'hHistory': return null;
        case 'hCount': return Number.isInteger(cond.p.n) && cond.p.n >= 0 ? null : 'number';
        case 'hNear':
            if (!cond.p.placeKey) return 'place';
            return Number.isFinite(cond.p.km) && cond.p.km >= 0 && cond.p.km <= NEAR_MAX_KM ? null : 'km';
        case 'hYears': return yearsAreRight(cond.p) ? null : 'years';
        case 'hItem': return cond.p.house ? null : 'house';
        case 'hList': return cond.p.listId ? null : 'list';
        case 'hText': return cond.p.query.trim() ? null : 'text';
    }
}

const houseListsOf = (data: StromData): ItemList[] => (data.personLists ?? []).filter(isItemList).filter(l => l.kind === 'houses');

/** The list of houses a condition names, or undefined. */
export function houseListOf(data: StromData, id: string): ItemList | undefined {
    return houseListsOf(data).find(l => l.id === id);
}

/** The condition on people that says whose houses `hPeople` or whose files `mPeople` takes (a person: null). */
export function peopleCond(p: ItemPeople): RuleCond | null {
    switch (p.by) {
        case 'rod': return { t: 'cond', c: 'rod', p: { rodIds: p.rodIds, rodName: p.rodName } };
        case 'line': return { t: 'cond', c: 'line', p: { directionId: p.directionId, lineName: p.lineName } };
        case 'list': return { t: 'cond', c: 'list', p: { listId: p.listId, listName: p.listName } };
        case 'person': return null;
    }
}

/** What the condition refers to and the tree has no more (it counts as empty), or null. `missingOf`: the same of a condition on people. */
export function itemCondMissing(index: LineageIndex, cond: HouseCond | MediaCond, missingOf: (cond: RuleCond) => Omit<MissingRef, 'path'> | null): Omit<MissingRef, 'path'> | null {
    if (isMediaCond(cond)) return mediaCondMissing(index, cond, missingOf);
    const data = index.data;
    switch (cond.c) {
        case 'hPeople': {
            const p = cond.p;
            if (p.by === 'person') return p.personId && !data.persons[p.personId] ? { kind: 'person', name: p.personName || '?' } : null;
            return missingOf(peopleCond(p)!);
        }
        case 'hNear': {
            const { placeKey, placeName } = cond.p;
            const here = !placeKey || placeInTree(index, placeKey) || housesOf(index).list.some(h => h.townKey === placeKey);
            return here ? null : { kind: 'place', name: placeName || placeKey };
        }
        case 'hItem': return cond.p.house && !ruleHouseOf(index, cond.p.house) ? { kind: 'house', name: cond.p.houseName || cond.p.house } : null;
        case 'hList': return cond.p.listId && !houseListOf(data, cond.p.listId) ? { kind: 'list', name: cond.p.listName || '?' } : null;
        default: return null;
    }
}

const entryOf = (data: StromData, house: TreeHouse): HouseUserData | undefined => data.houses?.[house.id];

/** Whether an output must not tell where the house stands: its location is hidden by hand. */
const hiddenOut = (data: StromData, house: TreeHouse, env: ListEnv): boolean => !!env.out && !!entryOf(data, house)?.hideLocation;

/** The point a rule may go by (a person's, else the research's `found`); for an output a hidden house has none, whoever gave it. */
const pointOf = (data: StromData, house: TreeHouse, env: ListEnv, found?: { lat: number; lon: number }): { lat: number; lon: number } | null =>
    (hiddenOut(data, house, env) ? null : mapHouseLocation(house, data.houses, { location: found }));

/** Whether the rule goes by the houses' points, itself or through the lists it leads to. */
const asksPoints = (data: StromData, root: RuleNode): boolean =>
    [root, ...linkedLists(data.personLists ?? [], root).flatMap(l => l.custom?.root ?? [])]
        .some(node => askedOfResearch(data, node).some(what => what === 'located' || what === 'points'));

/** The people with a fact at each house, without years: read once per index. */
function peopleAt(index: LineageIndex, house: TreeHouse): Set<PersonId> {
    const { ruleData } = ruleCacheOf(index);
    let all = ruleData.get('housePeople') as Map<HouseId, Set<PersonId>> | undefined;
    if (!all) ruleData.set('housePeople', all = new Map());
    let hit = all.get(house.id);
    if (!hit) all.set(house.id, hit = livedAtHouse(house));
    return hit;
}

function computeHouses(index: LineageIndex, cond: HouseCond, env: ListEnv, st: EvalState): Set<HouseId> {
    const data = index.data;
    const all = housesOf(index).list;
    const where = (test: (h: TreeHouse) => boolean): Set<HouseId> => new Set(all.filter(test).map(h => h.id));
    switch (cond.c) {
        case 'hPeople': {
            const p = cond.p;
            const people = p.by === 'person' ? new Set(data.persons[p.personId]?.isPlaceholder ? [] : [p.personId]) : condSet(index, peopleCond(p)!, env, st);
            if (!people.size) return new Set();
            const min = p.min ?? 1;
            return where(h => {
                let n = 0;
                for (const id of yearsAreGiven(p.years) ? livedAtHouse(h, p.years) : peopleAt(index, h)) if (people.has(id) && ++n >= min) return true;
                return false;
            });
        }
        case 'hMarriedIn': {
            const y = cond.p.years;
            return where(h => h.marriedIn.some(m => !yearsAreGiven(y)
                || (m.year !== undefined && (y.from === undefined || m.year >= y.from) && (y.to === undefined || m.year <= y.to))));
        }
        case 'hHas': {
            const { what, have } = cond.p;
            const [asked] = askedOfResearch(data, cond);
            const known = asked ? houseFactsOf(data)?.[asked] : null;
            // For an output the tree's own points are enough for the houses it asks about (houseIdsOfList).
            if (asked && !known && !(env.out && asked === 'located')) return new Set();
            const has = (h: TreeHouse): boolean => {
                switch (what) {
                    // Only whether there is one: no picture is loaded for this.
                    case 'portrait': return hasHousePortrait(entryOf(data, h)) || known!.has(h.id) || !!st.pictured?.has(h.id);
                    case 'location': return !!pointOf(data, h, env) || (!!known?.has(h.id) && !hiddenOut(data, h, env));
                    case 'name': return !!h.name || known!.has(h.id);
                    case 'story': case 'research': return known!.has(h.id);
                }
            };
            return where(h => has(h) === have);
        }
        case 'hHistory': return where(h => h.overThreshold);
        case 'hCount': {
            const { what, cmp, n } = cond.p;
            return where(h => (cmp === 'min' ? h[what] >= n : h[what] <= n));
        }
        case 'hNear': {
            const p = cond.p;
            const { keys, sameTown } = houseKeysNear(index, p);
            const center = p.km > 0 ? geoOfKey(data, p.placeKey) : null;
            const points = center ? houseFactsOf(data)?.points : null;
            if (center && !points && !env.out) return new Set();
            return where(h => {
                if (keys.has(h.townKey) || sameTown(h.ref.town)) return true;
                if (!center) return false;
                // Where the map draws the house; its town only when it has no point.
                const at = pointOf(data, h, env, points?.get(h.id)) ?? geoOfKey(data, h.townKey);
                return !!at && haversineKm(center, at) <= p.km;
            });
        }
        case 'hYears': {
            const { from = Number.NEGATIVE_INFINITY, to = Number.POSITIVE_INFINITY } = cond.p;
            return where(h => !!h.period && h.period.from <= to && h.period.to >= from);
        }
        case 'hItem': {
            const house = ruleHouseOf(index, cond.p.house);
            return new Set(house ? [house.id] : []);
        }
        case 'hList': {
            const list = houseListOf(data, cond.p.listId);
            return list ? houseIdsOfList(index, list, env, st) : new Set();
        }
        case 'hText': {
            const words = foldSearch(cond.p.query).split(/\s+/).filter(Boolean);
            return where(h => {
                const text = foldSearch([h.ref.town, h.text, ...h.numbers.map(n => n.house), h.name ?? ''].join(' \u0001 '));
                return words.every(w => text.includes(w));
            });
        }
    }
}

function houseSet(index: LineageIndex, cond: HouseCond, env: ListEnv, st: EvalState): Set<HouseId> {
    if (itemCondNeed(cond) || condMissing(index, cond)) return new Set();
    // What depends on another list depends on the lists above it (a loop), so it is not kept.
    // Neither is what a list's own word on the pictures decides (picturedElsewhere).
    const keep = cond.c !== 'hList' && !(cond.c === 'hPeople' && cond.p.by === 'list') && !(st.pictured?.size && asksPortrait(cond));
    if (!keep) return computeHouses(index, cond, env, st);
    const { ruleData } = ruleCacheOf(index);
    const facts = askedOfResearch(index.data, cond).length ? [houseFactsOf(index.data)?.key ?? '-', !!env.out] : '';
    const key = `houses:${JSON.stringify([cond.c, cond.p, facts])}`;
    let hit = ruleData.get(key) as Set<HouseId> | undefined;
    if (!hit) ruleData.set(key, hit = computeHouses(index, cond, env, st));
    return hit;
}

// ---------------------------------------------------------------------------
// Groups, whole rules, lists
// ---------------------------------------------------------------------------

/** What a condition or group gives: houses, or files by their id (MediaFacts). */
function evalItems(index: LineageIndex, node: RuleNode, env: ListEnv, st: EvalState): Set<string> {
    if (node.t === 'group') return combineGroup(node, n => evalItems(index, n, env, st));
    if (!isItemCond(node)) return new Set();
    if (!isMediaCond(node)) return houseSet(index, node, env, st);
    if (itemCondNeed(node) || condMissing(index, node)) return new Set();
    return mediaSet(index, node, env, st, list => mediaIdsOfList(index, list, env, st));
}

/** The houses of a condition or group (or its files, each content once), as evalNode for people. */
export function evalItemNode(index: LineageIndex, node: RuleNode, env: ListEnv = {}, st: EvalState = { visiting: new Set() }): Set<string> {
    const ids = evalItems(index, node, env, st);
    return asksMedia(node) ? eachMediaOnce(index.data, ids) : ids;
}

/** Whether this browser or the research has a picture of the house. */
const picturedHere = (data: StromData, house: TreeHouse): boolean => hasHousePortrait(entryOf(data, house)) || !!houseFactsOf(data)?.pictured?.has(house.id);

/**
 * The houses the list says have a picture in another browser: a portrait is not sent to the research, so a browser
 * without it takes the word of the list's content (`pic`) and does not take the house out. An automatic list of an older
 * app says nothing: a house stays there when nothing but a picture explains it.
 */
function picturedElsewhere(index: LineageIndex, list: ItemList, root: RuleGroup, env: ListEnv = {}, visiting: ReadonlySet<string> = new Set([list.id])): Set<HouseId> {
    const out = new Set<HouseId>();
    if (list.kind !== 'houses' || !list.houses?.length || !asksPortrait(root)) return out;
    const { byId } = housesOf(index);
    const unsaid = new Set<HouseId>();
    for (const item of list.houses) {
        const house = item.pic === false ? undefined : byId.get(item.house);
        if (!house || picturedHere(index.data, house)) continue;
        if (item.pic) out.add(house.id);
        else if (list.custom?.auto) unsaid.add(house.id);
    }
    if (!unsaid.size) return out;
    const without = evalItems(index, root, env, { visiting: new Set(visiting), pictured: out });
    const having = evalItems(index, root, env, { visiting: new Set(visiting), pictured: new Set([...out, ...unsaid]) });
    for (const id of unsaid) if (having.has(id) && !without.has(id)) out.add(id);
    return out;
}

/** The counts of the preview, in the shape evalRuleCounts gives them for people. */
export function evalItemRuleCounts(index: LineageIndex, root: RuleGroup, env: ListEnv = {}, listId?: string): RuleCounts {
    const list = listId ? houseListOf(index.data, listId) : undefined;
    // The pictures by the list's own rule: the one being written may be another.
    const pictured = list?.custom && asksPortrait(root) ? picturedElsewhere(index, list, list.custom.root, env) : undefined;
    const st: EvalState = { visiting: new Set(listId ? [listId] : []), pictured };
    return countRule(root, node => evalItemNode(index, node, env, st));
}

/** The houses of a list: what it holds, or what its rule gives now (the last content while the rule cannot be worked out). */
export function houseIdsOfList(index: LineageIndex, list: ItemList, env: ListEnv = {}, st: EvalState = { visiting: new Set() }): Set<HouseId> {
    if (st.visiting.has(list.id)) return new Set();
    if (list.custom?.auto && itemRuleKnown(index, list.custom)) {
        const visiting = new Set([...st.visiting, list.id]);
        return evalItems(index, list.custom.root, env, { visiting, pictured: picturedElsewhere(index, list, list.custom.root, env, visiting) });
    }
    const { byId, list: all } = housesOf(index);
    const ids = new Set((list.houses ?? []).flatMap(h => byId.get(h.house)?.id ?? []));
    // For an output: what the last content says by the point of a house hidden by hand is said without it.
    if (env.out && list.custom?.auto && asksPoints(index.data, list.custom.root)) {
        const hidden = all.filter(h => hiddenOut(index.data, h, env));
        const without = hidden.length ? evalItems(index, list.custom.root, env, { visiting: new Set([...st.visiting, list.id]) }) : ids;
        for (const h of hidden) if (without.has(h.id)) ids.add(h.id); else ids.delete(h.id);
    }
    return ids;
}

/** The files of a list of materials, the same way. */
function mediaIdsOfList(index: LineageIndex, list: ItemList, env: ListEnv, st: EvalState): Set<string> {
    if (st.visiting.has(list.id)) return new Set();
    if (list.custom?.auto && itemRuleKnown(index, list.custom)) {
        return evalItems(index, list.custom.root, env, { visiting: new Set([...st.visiting, list.id]) });
    }
    return hiddenPointTells(index, list, env) ? mediaWithoutHidden(index, list, env, st) : storedMediaIds(index.data, list);
}

/** Whether for an output a list of houses or people the rule of `list` leads to is another without the points of the houses hidden by hand. */
function hiddenPointTells(index: LineageIndex, list: ItemList, env: ListEnv): boolean {
    if (!env.out || !list.custom?.auto || !asksPoints(index.data, list.custom.root)) return false;
    const { out: _out, ...within } = env;
    return linkedLists(index.data.personLists ?? [], list.custom.root).some(l => {
        if (!l.custom?.auto) return false;
        if (isItemList(l) && l.kind === 'media') return false;
        const ids = (e: ListEnv): ReadonlySet<string> => (isItemList(l) ? houseIdsOfList(index, l, e) : new Set(listPersonIds(index, l, e)));
        const app = ids(within), out = ids(env);
        return app.size !== out.size || [...app].some(id => !out.has(id));
    });
}

/**
 * The files of a list of materials whose rule cannot be worked out now and whose last content may say where a hidden house
 * stands: what the rule gives without its point, only of the files whose houses are known (none while the files are not).
 */
function mediaWithoutHidden(index: LineageIndex, list: ItemList, env: ListEnv, st: EvalState): Set<string> {
    const facts = mediaFactsNow(index.data);
    if (!facts) return new Set();
    const own = new Set<string>(housesOf(index).list.flatMap(houseGroupIds));
    const given = evalItems(index, list.custom!.root, env, { visiting: new Set([...st.visiting, list.id]) });
    return new Set(facts.files.filter(f => given.has(f.id) && f.houses.every(k => own.has(k))).map(f => f.id));
}

/**
 * The items a rule of a list of houses gives, in the houses' order (town, number). `had`: the list as it was — a house's
 * known record goes on with it, and what it says of the pictures other browsers have.
 */
export function itemRuleItems(index: LineageIndex, custom: CustomRule, env: ListEnv = {}, listId?: string, had?: ItemList): ListHouseItem[] {
    const visiting = new Set(listId ? [listId] : []);
    const elsewhere = had ? picturedElsewhere(index, had, custom.root, env, visiting) : new Set<HouseId>();
    const ids = evalItems(index, custom.root, env, { visiting, pictured: elsewhere });
    const records = new Map((had?.houses ?? []).filter(h => h.id).map(h => [h.house, h.id!]));
    const said = new Set((had?.houses ?? []).filter(h => h.pic).map(h => h.house));
    const asks = asksPortrait(custom.root);
    const kept = houseFactsOf(index.data)?.pictured;
    return housesOf(index).list.filter(h => ids.has(h.id)).map(h => {
        const id = records.get(h.id);
        // What a list once said stays: only taking the portrait away takes it back (listsWithPortraitsGone).
        const pic = said.has(h.id) || elsewhere.has(h.id) || (hasHousePortrait(entryOf(index.data, h)) && !kept?.has(h.id));
        return { house: h.id, name: houseTitle(h), ...(id ? { id } : {}), ...(asks ? { pic } : {}) };
    });
}

/** The items a rule of a list of materials gives, by date and name; none while the files are not known (itemRuleKnown). */
export function mediaRuleItems(index: LineageIndex, custom: CustomRule, env: ListEnv = {}, listId?: string): ListFileItem[] {
    return mediaItemsOf(index.data, evalItems(index, custom.root, env, { visiting: new Set(listId ? [listId] : []) }));
}

/** The items of a list (their listItemKey) its rule does not give: what "Keep by the rule" takes out of it. */
export function itemKeysOutsideRule(index: LineageIndex, list: ItemList, env: ListEnv = {}): string[] {
    if (!list.custom || !itemRuleKnown(index, list.custom)) return [];
    if (list.kind === 'media') {
        const find = sameFileFinder(mediaRuleItems(index, list.custom, env, list.id));
        // Only what is shown: a hidden or deleted file is not in the list for anyone.
        return mediaItemsOf(index.data, storedMediaIds(index.data, list)).filter(i => !find(i)).map(listItemKey);
    }
    const found = new Set(itemRuleItems(index, list.custom, env, list.id, list).map(h => h.house));
    return [...houseIdsOfList(index, list, env)].filter(id => !found.has(id));
}

/**
 * The list with what is in it now: an automatic list of houses or materials with what its rule gives, any other (and one
 * whose rule cannot be worked out now) as it is. Everyone who shows or walks a list of houses or files asks this first.
 */
export function liveItemList(index: LineageIndex, list: ItemList, env: ListEnv = {}): ItemList {
    if (!list.custom?.auto || !itemRuleKnown(index, list.custom)) return list;
    const { ruleData } = ruleCacheOf(index);
    // A rule may lead through lists that depend on the day, the home person or the research: the key names them all.
    const key = `itemList:${JSON.stringify([list.id, list.custom, houseFactsOf(index.data)?.key ?? '', list.kind === 'media' ? mediaFactsNow(index.data)?.key ?? '' : '', Math.floor((env.now ?? Date.now()) / 60_000), env.homeId ?? '', env.lang ?? '', !!env.out, linkedListsKey(index.data, list.custom.root),
        asksPortrait(list.custom.root) ? list.houses?.map(h => [h.house, h.pic ?? null]) : null])}`;
    let items = ruleData.get(key) as ListItem[] | undefined;
    if (!items) {
        ruleData.set(key, items = list.kind === 'media' ? mediaRuleItems(index, list.custom, env, list.id) : itemRuleItems(index, list.custom, env, list.id, list));
    }
    return { ...list, [list.kind]: items };
}

/**
 * The list as an output may tell it: its houses or files now, and while its rule cannot be worked out its last content
 * without what only the point of a house hidden by hand says (houseIdsOfList, mediaWithoutHidden).
 */
export function itemListForOut(index: LineageIndex, list: ItemList): ItemList {
    const env: ListEnv = { out: true };
    if (!list.custom?.auto) return list;
    if (list.kind === 'media') {
        if (itemRuleKnown(index, list.custom) || !hiddenPointTells(index, list, env)) return liveItemList(index, list, env);
        return { ...list, media: mediaItemsOf(index.data, mediaWithoutHidden(index, list, env, { visiting: new Set() })) };
    }
    const ids = houseIdsOfList(index, list, env);
    return { ...list, houses: housesOf(index).list.filter(h => ids.has(h.id)).map(h => ({ house: h.id, name: houseTitle(h) })) };
}

/**
 * Whether the item says of the picture what the stored one does not. An older app's item without a word is not written
 * again for it alone, only when the portrait is here: a browser that knows nothing new changes nothing.
 */
function picSaid(index: LineageIndex, now: ListHouseItem, stored: ListHouseItem): boolean {
    if (now.pic === stored.pic) return false;
    return stored.pic !== undefined || (!!now.pic && hasHousePortrait(index.data.houses?.[now.house]));
}

/**
 * An automatic list with its stored houses or files (what an older app shows) brought up to what is in it now, or null
 * when they are the same or cannot be worked out. As much as a list may hold; `updated` stays: the list did not change.
 */
export function withItemSnapshot(index: LineageIndex, list: PersonList, env: ListEnv = {}): PersonList | null {
    if (!isItemList(list) || !listIsAuto(list) || !itemRuleKnown(index, list.custom!)) return null;
    if (list.kind === 'media') {
        const media = mediaSnapshot(list.media ?? [], fittingMedia(liveItemList(index, list, env)));
        return media && { ...list, media };
    }
    const houses = fittingHouses(liveItemList(index, list, env));
    const old = list.houses ?? [];
    if (houses.length === old.length && houses.every((h, i) => h.house === old[i].house && h.name === old[i].name && !picSaid(index, h, old[i]))) return null;
    return { ...list, houses };
}

/** "Freeze": fixed with the houses or files it has now, the rule kept ("Add from the rule"). */
export function withItemFrozen(index: LineageIndex, list: ItemList): ItemList {
    if (!list.custom?.auto) return list;
    return { ...liveItemList(index, list), custom: { ...list.custom, auto: false } };
}

/** "Keep by the rule": automatic again, with what its rule gives now. */
export function withItemKeptByRule(index: LineageIndex, list: ItemList): ItemList {
    if (!list.custom || list.custom.auto) return list;
    return withRuleSet(index, list, { ...list.custom, auto: true });
}

/** The list with this rule: an automatic one takes its houses or files now (and no order by hand), a fixed one keeps what it has. */
export function withRuleSet(index: LineageIndex, list: ItemList, custom: CustomRule & { auto: boolean }): ItemList {
    // The rule set here replaces one of a newer app kept as it came.
    const { customUnknown: _unknown, ...rest } = liveItemList(index, list);
    const next = { ...rest, custom } as ItemList;
    if (!custom.auto) return next;
    // Only a rule asking for the pictures says something by what it holds: a house here by another rule or by hand does not.
    if (next.houses && !(list.custom?.auto && asksPortrait(list.custom.root))) next.houses = next.houses.map(h => (h.pic === undefined ? { ...h, pic: false } : h));
    const sort = (next.sort as string) === 'manual' ? AUTO_ITEM_SORT[next.kind] as string as ItemList['sort'] : next.sort;
    const live = liveItemList(index, { ...next, sort });
    return live.kind === 'houses' ? { ...live, houses: fittingHouses(live) } : { ...live, media: fittingMedia(live) };
}

/** "Add from the rule": the rule's houses or files the list has not got, at its end; null while the rule cannot be worked out. */
export function withItemRuleFilled(index: LineageIndex, list: ItemList, env: ListEnv = {}): { list: ItemList; added: number } | null {
    if (!list.custom || list.custom.auto) return { list, added: 0 };
    if (!itemRuleKnown(index, list.custom)) return null;
    if (list.kind === 'media') {
        const had = storedMediaIds(index.data, list);
        const find = sameFileFinder([...(list.media ?? []), ...mediaItemsOf(index.data, had)]);
        const media = mediaRuleItems(index, list.custom, env, list.id).filter(i => !find(i));
        return media.length ? { list: { ...list, media: [...(list.media ?? []), ...media] }, added: media.length } : { list, added: 0 };
    }
    const have = houseIdsOfList(index, list, env);
    const fresh = itemRuleItems(index, list.custom, env, list.id, list).filter(h => !have.has(h.house));
    return fresh.length ? { list: { ...list, houses: [...(list.houses ?? []), ...fresh] }, added: fresh.length } : { list, added: 0 };
}

/** As many houses of the list as its record may hold. */
function fittingHouses(list: ItemList): ListHouseItem[] {
    let houses = (list.houses ?? []).slice(0, MAX_LIST_ITEMS);
    while (houses.length && itemListBytes({ ...list, houses }) > MAX_LIST_BYTES) houses = houses.slice(0, Math.floor(houses.length * 0.9));
    return houses;
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** One condition in words; `missing`: what it refers to is no longer in the tree. */
export function itemCondLabel(cond: HouseCond | MediaCond, index: LineageIndex | undefined, missing: boolean): string {
    if (isMediaCond(cond)) return mediaCondLabel(cond, index, missing);
    const t = strings.lists.rules;
    const say = t.h.say;
    const data = index?.data;
    const not = !!cond.not;
    const y = (years: RuleYears | undefined): string | null => (yearsAreGiven(years) ? yearsText(years) : null);
    switch (cond.c) {
        case 'hPeople': return say.people(cond.p.by, gone(peopleName(cond.p, index), missing), cond.p.min ?? 1, y(cond.p.years), not);
        case 'hMarriedIn': return say.marriedIn(y(cond.p.years), not);
        case 'hHas': return say.has(cond.p.what, cond.p.have, not);
        case 'hHistory': return say.history(not);
        case 'hCount': return say.count(cond.p.what, cond.p.cmp, cond.p.n, not);
        case 'hNear': return say.near(gone(cond.p.placeName || cond.p.placeKey, missing), cond.p.km, !!cond.p.below);
        case 'hYears': return say.years(yearsText(cond.p), not);
        case 'hItem': {
            const house = index ? ruleHouseOf(index, cond.p.house) : null;
            return gone(house ? houseTitle(house) : cond.p.houseName || cond.p.house, missing);
        }
        case 'hList': return t.say.list(gone((data && houseListOf(data, cond.p.listId)?.name) || cond.p.listName || '?', missing));
        case 'hText': return say.text(cond.p.query.trim());
    }
}

/** The name of the people whose houses `hPeople` or files `mPeople` takes, as the tree has it now, else as it was stored. */
export function peopleName(p: ItemPeople, index?: LineageIndex): string {
    const data = index?.data;
    switch (p.by) {
        case 'rod': {
            const labels = index ? rodLabels(index) : null;
            return p.rodIds.map(id => labels?.get(id as RodId) ?? '').filter(Boolean).join(', ') || p.rodName || '?';
        }
        case 'line': {
            const line = index ? researchLinesOfIndex(index).lines.find(l => l.id === p.directionId) : undefined;
            return line ? `${line.id} ${line.name}` : p.lineName || p.directionId;
        }
        case 'list': return data?.personLists?.find(l => l.id === p.listId)?.name || p.listName || '?';
        case 'person': {
            const person = data?.persons[p.personId];
            return person ? shownName(person) : p.personName || '?';
        }
    }
}

/** The name of a condition in the builder and its catalog, of either kind of rule. */
export function condName(cond: RuleCond): string {
    const t = strings.lists.rules;
    if (!isItemCond(cond)) return t.cond[cond.c];
    if (isMediaCond(cond)) return cond.c === 'mPeople' ? t.m.people[cond.p.by] : t.m.cond[cond.c];
    return cond.c === 'hPeople' ? t.h.people[cond.p.by] : t.h.cond[cond.c];
}

/** A whole rule in words. */
export function itemCustomLabel(custom: CustomRule | RuleGroup, index?: LineageIndex): string {
    return ruleLabel('root' in custom ? custom.root : custom, index);
}
