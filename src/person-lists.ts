/**
 * Lists of people (spec 084): who is in a list, in which order, what it says
 * of its people, and the changes a list allows. The one interface for "the
 * people of a list" — the lists dialog, the Table's scope, the slideshow and
 * the exports all ask `listPersonIds`.
 *
 * A fixed list holds its people (`personIds`); an automatic one is worked out
 * from its rule each time: a family line, ancestors or descendants (blood
 * members only, Q2), a research line (as the Table's line chip), a Table
 * filter (persons, or both partners of the unions) or "added in the last
 * n days". Placeholders and people no longer in the tree are never in a list.
 *
 * Results are cached per lineage index (one per data revision): a list is
 * evaluated once per revision, however many places ask.
 */

import type { Gender, Person, PersonId, PersonList, PersonListRule, PersonListSort, StromData } from './types.js';
import { buildLineages, rodLabels, selection, type LineageIndex, type RodId } from './lineage.js';
import { assignGenerations } from './generations.js';
import { parseFlexDate } from './dates.js';
import { imageLoads } from './image-loads.js';
import { personEvidence, unionsByPerson } from './evidence-level.js';
import { shownName } from './person-name.js';
import { personHasStory } from './story-text.js';
import { getCurrentLanguage, strings, type Language } from './strings.js';
import { inLine, researchLinesOf } from './ui/table-view/table-research.js';
import { buildTableModel, rowsOf, type TableModel } from './ui/table-view/table-model.js';
import { filterRows, sortRows, type FilterItem, type TableFilter } from './ui/table-view/table-filter.js';
import { isPeopleList } from './list-kinds.js';
import { ADDED30_DAYS, addedTime, cleanListRequestText, listIsAuto, personListsOf } from './person-lists-data.js';
import { houseFactsOf } from './item-list-rules.js';
import { customLabel, customPersonIds, customToRule, linkedListsKey, type FilterWords } from './person-list-rules.js';

export * from './person-lists-data.js';

/** What a list's evaluation may need beyond the tree. */
export interface ListEnv {
    /** The home person (the Table's blood relatives and partner order); none = the Table's default. */
    homeId?: PersonId | null;
    /** The UI language (name order); default the current one. */
    lang?: Language;
    /** Now in ms (the "added" rule); default Date.now(). */
    now?: number;
    /** The Table's model when the caller has one (a tableFilter rule then filters exactly what the Table shows). */
    tableModel?: TableModel;
    /** Worked out for an output: a house's location hidden by hand counts only as far as the tree itself has it (spec 145 T10). */
    out?: true;
}

/** The kind a list shows (icon, badge): a fixed checklist is a work list. */
export type ListKind = 'fixed' | 'auto' | 'work';

export function listKind(list: PersonList): ListKind {
    return listIsAuto(list) ? 'auto' : list.checklist ? 'work' : 'fixed';
}

/** Whether a custom rule's people depend on now (added / changed) or on the Table's home and language. */
function customDepends(node: import('./types.js').RuleNode): { now: boolean; table: boolean } {
    if (node.t === 'cond') {
        return {
            now: node.c === 'added' || node.c === 'changed',
            table: node.c === 'tableFilter' || node.c === 'alive' || node.c === 'deathAge' || node.c === 'has' || node.c === 'count' || node.c === 'list'
                || node.c === 'livedInHouseList',
        };
    }
    const out = { now: false, table: false };
    for (const n of node.items) {
        const d = customDepends(n);
        out.now ||= d.now;
        out.table ||= d.table;
    }
    return out;
}

/** A list's shown name: the ready-made one follows its period until renamed. */
export function listDisplayName(list: PersonList): string {
    if (list.name) return list.name;
    if (list.builtin === 'added30') {
        const days = list.rule?.kind === 'added' ? list.rule.days : ADDED30_DAYS;
        return days === ADDED30_DAYS ? strings.lists.builtin.added30 : strings.lists.rule.added(days);
    }
    return '';
}

// ---------------------------------------------------------------------------
// Per-index caches
// ---------------------------------------------------------------------------

interface IndexCache {
    lists: Map<string, PersonId[]>;
    generations?: Map<string, number>;
    unions?: ReturnType<typeof unionsByPerson>;
    tableModels: Map<string, TableModel>;
    lines?: ReturnType<typeof researchLinesOf>;
    /** The people of each condition of custom rules (spec 136 D2), by condCacheKey. */
    conds: Map<string, Set<PersonId>>;
    /** What the custom rules work out once per index (places of people, files…), by name. */
    ruleData: Map<string, unknown>;
}

const caches = new WeakMap<LineageIndex, IndexCache>();

function cacheOf(index: LineageIndex): IndexCache {
    let c = caches.get(index);
    if (!c) { c = { lists: new Map(), tableModels: new Map(), conds: new Map(), ruleData: new Map() }; caches.set(index, c); }
    return c;
}

/** The caches custom rules keep per index (src/person-list-rules.ts): the conditions' people and what they work out once. */
export function ruleCacheOf(index: LineageIndex): { conds: Map<string, Set<PersonId>>; ruleData: Map<string, unknown> } {
    return cacheOf(index);
}

/** The research lines of the index's tree (cached). */
export function researchLinesOfIndex(index: LineageIndex): ReturnType<typeof researchLinesOf> {
    return cacheOf(index).lines ??= researchLinesOf(index.data);
}

const indexByData = new WeakMap<StromData, LineageIndex>();

/** The lineage index of a tree object (cached by identity; DataManager.getLineageIndex caches by revision). */
export function lineageIndexOf(data: StromData): LineageIndex {
    let idx = indexByData.get(data);
    if (!idx) { idx = buildLineages(data); indexByData.set(data, idx); }
    return idx;
}

const DAY_MS = 86_400_000;

function real(data: StromData, id: string): Person | null {
    const p = data.persons[id as PersonId];
    return p && !p.isPlaceholder ? p : null;
}

/** The Table's model for a list's evaluation (the caller's when it is of this tree, else one per home person and language). */
export function tableModelOf(index: LineageIndex, env: ListEnv): TableModel {
    if (env.tableModel && env.tableModel.data === index.data) return env.tableModel;
    const lang = env.lang ?? getCurrentLanguage();
    const key = `${env.homeId ?? ''}|${lang}`;
    const c = cacheOf(index);
    let m = c.tableModels.get(key);
    if (!m) { m = buildTableModel(index.data, { rev: 0, homeId: env.homeId ?? null, lang }); c.tableModels.set(key, m); }
    return m;
}

// ---------------------------------------------------------------------------
// The rule
// ---------------------------------------------------------------------------

/** The people a rule finds, in its own order (no placeholders, no duplicates). */
export function rulePersonIds(index: LineageIndex, rule: PersonListRule, env: ListEnv = {}): PersonId[] {
    const data = index.data;
    const out: PersonId[] = [];
    const seen = new Set<string>();
    const push = (id: string): void => {
        if (seen.has(id) || !real(data, id)) return;
        seen.add(id);
        out.push(id as PersonId);
    };
    switch (rule.kind) {
        case 'rods':
            for (const id of selection(index, { kind: 'rods', rodIds: rule.rodIds as RodId[] }).memberIds) push(id);
            break;
        case 'ancestors':
        case 'descendants':
            if (!data.persons[rule.personId]) break;
            for (const id of selection(index, { kind: rule.kind, personId: rule.personId, generations: rule.generations }).memberIds) push(id);
            break;
        case 'line': {
            const lines = cacheOf(index).lines ??= researchLinesOf(data);
            if (lines.source === 'none') break;
            for (const p of Object.values(data.persons)) {
                if (!p || p.isPlaceholder) continue;
                if (inLine(lines, p, rule.directionId)) push(p.id);
            }
            break;
        }
        case 'tableFilter': {
            const model = tableModelOf(index, env);
            const type = rule.rowType;
            const filter: TableFilter = { op: 'and', items: rule.filter.items as unknown as FilterItem[] };
            const { rows } = filterRows(model, type, rowsOf(model, type), filter);
            const sorted = rule.sort.length
                ? sortRows(model, type, rows, rule.sort.map(s => ({ col: s.col, dir: s.dir === -1 ? 'desc' as const : 'asc' as const })))
                : rows;
            for (const row of sorted) {
                if (row.kind === 'person') push(row.id);
                else if (row.kind === 'union') { if (row.p1) push(row.p1.id); if (row.p2) push(row.p2.id); }
            }
            break;
        }
        case 'added': {
            const from = startOfDay(env.now ?? Date.now()) - (rule.days - 1) * DAY_MS;
            for (const p of Object.values(data.persons)) {
                if (!p || p.isPlaceholder || !p.addedAt) continue;
                const t = addedTime(p.addedAt);
                if (Number.isFinite(t) && t >= from) push(p.id);
            }
            break;
        }
    }
    return out;
}

/** Local midnight of the day of `ms` ("the last 30 days" counts today as the first). */
export function startOfDay(ms: number): number {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}

/** Why a rule finds nothing any more (spec 084 §7): its person, family line or research line is gone; null when it still works. */
export function ruleBroken(index: LineageIndex, rule: PersonListRule | undefined): { kind: 'person'; name: string } | { kind: 'rod' } | { kind: 'line' } | null {
    if (!rule) return null;
    switch (rule.kind) {
        case 'ancestors':
        case 'descendants':
            return index.data.persons[rule.personId] ? null : { kind: 'person', name: rule.personName ?? '?' };
        case 'rods':
            return rule.rodIds.some(id => index.rods.has(id as RodId)) ? null : { kind: 'rod' };
        case 'line': {
            const lines = cacheOf(index).lines ??= researchLinesOf(index.data);
            return lines.lines.some(l => l.id === rule.directionId) ? null : { kind: 'line' };
        }
        default:
            return null;
    }
}

/** A rule in words ("Ancestors of Anna Nováková, up to 4 generations"). `filterLabel` words a Table filter. */
export function ruleLabel(rule: PersonListRule, index?: LineageIndex, filterLabel?: (rule: Extract<PersonListRule, { kind: 'tableFilter' }>) => string): string {
    const t = strings.lists.rule;
    const data = index?.data;
    switch (rule.kind) {
        case 'ancestors':
        case 'descendants': {
            const p = data?.persons[rule.personId];
            const name = p ? shownName(p) : rule.personName ?? '?';
            return rule.kind === 'ancestors' ? t.anc(name, rule.generations) : t.des(name, rule.generations);
        }
        case 'rods': {
            const labels = index ? rodLabels(index) : null;
            const names = rule.rodIds.map(id => labels?.get(id as RodId) ?? '').filter(Boolean);
            return t.rod(names.length ? names.join(', ') : '?');
        }
        case 'line': {
            const line = data ? (index ? (cacheOf(index).lines ??= researchLinesOf(data)) : researchLinesOf(data)).lines.find(l => l.id === rule.directionId) : undefined;
            return t.line(line ? `${line.id} ${line.name}` : rule.lineName ?? rule.directionId);
        }
        case 'tableFilter': {
            const f = filterLabel ? filterLabel(rule) : String(rule.filter.items.length);
            return rule.rowType === 'unions' ? t.unions(f) : t.filter(f);
        }
        case 'added':
            return t.added(rule.days);
    }
}

/**
 * A list's rule in words (§8): a custom rule's by customLabel, else the
 * one-condition rule's; '' for a list without a rule.
 */
export function listRuleLabel(list: PersonList, index?: LineageIndex, filterLabel?: (rule: Extract<PersonListRule, { kind: 'tableFilter' }>) => string): string {
    if (list.custom) {
        const words: FilterWords | undefined = filterLabel
            ? p => filterLabel({ kind: 'tableFilter', rowType: p.rowType, filter: p.filter, sort: p.sort })
            : undefined;
        return customLabel(list.custom, index, words);
    }
    return list.rule ? ruleLabel(list.rule, index, filterLabel) : '';
}

// ---------------------------------------------------------------------------
// Order
// ---------------------------------------------------------------------------

function birthKey(p: Person | null): number {
    const d = parseFlexDate(p?.birthDate);
    return d ? d.year * 10000 + (d.month ?? 0) * 100 + (d.day ?? 0) : Number.POSITIVE_INFINITY;
}

function byId(a: string, b: string): number {
    return a < b ? -1 : a > b ? 1 : 0;
}

/** Generations from the rule's person (ancestors up, descendants down), over the rule's members only. */
function ruleGenerations(index: LineageIndex, rule: Extract<PersonListRule, { kind: 'ancestors' | 'descendants' }>, members: ReadonlySet<string>): Map<string, number> {
    const data = index.data;
    const out = new Map<string, number>([[rule.personId, 0]]);
    let frontier: string[] = [rule.personId];
    for (let d = 1; frontier.length; d++) {
        const next: string[] = [];
        for (const id of frontier) {
            const p = data.persons[id as PersonId];
            if (!p) continue;
            const step = rule.kind === 'ancestors' ? p.parentIds ?? [] : p.childIds ?? [];
            for (const x of step) {
                if (out.has(x) || !members.has(x)) continue;
                out.set(x, d);
                next.push(x);
            }
        }
        frontier = next;
    }
    return out;
}

/** The generation shown beside a person of the list (the rule's for ancestors / descendants, else the Table's). */
export function listGenerations(index: LineageIndex, list: PersonList, ids: readonly PersonId[]): Map<string, number> {
    const rule = list.custom ? customToRule(list.custom) : list.rule;
    if (rule && (rule.kind === 'ancestors' || rule.kind === 'descendants')) return ruleGenerations(index, rule, new Set(ids));
    const c = cacheOf(index);
    return c.generations ??= assignGenerations(index.data);
}

/** `ids` in the order `sort` gives (manual: as given). */
export function sortListIds(index: LineageIndex, list: PersonList, ids: readonly PersonId[], sort: PersonListSort = list.sort, env: ListEnv = {}): PersonId[] {
    const data = index.data;
    const old = (a: PersonId, b: PersonId): number => (birthKey(data.persons[a]) - birthKey(data.persons[b])) || byId(a, b);
    switch (sort) {
        case 'manual':
            return ids.slice();
        case 'old':
            return ids.slice().sort(old);
        case 'gen': {
            const gens = listGenerations(index, list, ids);
            const g = (id: string): number => gens.get(id) ?? Number.POSITIVE_INFINITY;
            return ids.slice().sort((a, b) => (g(a) - g(b)) || old(a, b));
        }
        case 'name': {
            const collator = new Intl.Collator(env.lang ?? getCurrentLanguage(), { sensitivity: 'base' });
            const nameOf = (id: PersonId): [string, string] => [data.persons[id]?.lastName ?? '', data.persons[id]?.firstName ?? ''];
            return ids.slice().sort((a, b) => {
                const [la, fa] = nameOf(a);
                const [lb, fb] = nameOf(b);
                return collator.compare(la, lb) || collator.compare(fa, fb) || old(a, b);
            });
        }
        case 'added': {
            const at = (id: PersonId): number => {
                const t = addedTime(data.persons[id]?.addedAt);
                return Number.isFinite(t) ? t : Number.NEGATIVE_INFINITY;
            };
            return ids.slice().sort((a, b) => (at(b) - at(a)) || old(a, b));
        }
    }
}

// ---------------------------------------------------------------------------
// The people of a list
// ---------------------------------------------------------------------------

function signature(data: StromData, list: PersonList, env: ListEnv): string {
    const auto = listIsAuto(list);
    const dep = list.custom && auto ? customDepends(list.custom.root) : null;
    const day = list.rule?.kind === 'added' ? startOfDay(env.now ?? Date.now())
        : dep?.now ? Math.floor((env.now ?? Date.now()) / 60_000) : 0;
    const table = (list.rule?.kind === 'tableFilter' && auto) || dep?.table ? `${env.homeId ?? ''}|${env.lang ?? getCurrentLanguage()}` : '';
    // A list it leads to may ask what the research knows of the houses (spec 202).
    const facts = dep?.table ? houseFactsOf(data)?.key ?? '' : '';
    const linked = list.custom && auto ? linkedListsKey(data, list.custom.root) : '';
    const lang = list.sort === 'name' ? env.lang ?? getCurrentLanguage() : '';
    return JSON.stringify([list.id, env.out ?? false, list.updated, list.sort, auto, list.rule ?? null, list.custom ?? null, list.personIds ?? null, day, table, lang, facts, linked]);
}

/**
 * The people of a list in the list's order: a fixed list's people still in
 * the tree, an automatic list's from its rule (a custom rule's when it has
 * one and is kept up to date, spec 136 D3); no placeholders. Cached per
 * index (one per data revision).
 */
export function listPersonIds(index: LineageIndex, list: PersonList, env: ListEnv = {}): PersonId[] {
    const c = cacheOf(index);
    const key = signature(index.data, list, env);
    const hit = c.lists.get(key);
    if (hit) return hit;
    const data = index.data;
    let ids: PersonId[];
    if (list.custom) ids = list.custom.auto ? customPersonIds(index, list.custom, env, list.id) : (list.personIds ?? []).filter(id => !!real(data, id));
    else if (list.dynamic && list.rule) ids = rulePersonIds(index, list.rule, env);
    else ids = (list.personIds ?? []).filter(id => !!real(data, id));
    const out = sortListIds(index, list, ids, list.sort, env);
    c.lists.set(key, out);
    return out;
}

/**
 * A list kept up to date by a custom rule with its stored people
 * (`personIds`, what an older app shows) brought up to its people now
 * (spec 136 D3), or null when they are the same. `updated` is left as it
 * is: the list itself did not change.
 */
export function withCustomSnapshot(index: LineageIndex, list: PersonList, env: ListEnv = {}): PersonList | null {
    if (!list.custom?.auto || !isPeopleList(list)) return null;
    const ids = listPersonIds(index, list, env);
    const old = list.personIds ?? [];
    if (!list.dynamic && old.length === ids.length && old.every((id, i) => id === ids[i])) return null;
    return { ...list, dynamic: false, personIds: ids.slice() };
}

/** How many people a list has. */
export function listCount(index: LineageIndex, list: PersonList, env: ListEnv = {}): number {
    return listPersonIds(index, list, env).length;
}

/** What the lists dialog says of a list's people (§2, K8.2). */
export interface ListSummary {
    persons: number;
    /** The earliest and latest birth year (null: no one has one). */
    birthMin: number | null;
    birthMax: number | null;
    withPhoto: number;
    withCitation: number;
    withStory: number;
    /** People without any citation (the clickable tile). */
    noCite: number;
    /** A checklist's people not yet done (absent for other lists). */
    left?: number;
}

export function listSummary(index: LineageIndex, list: PersonList, env: ListEnv = {}): ListSummary {
    const data = index.data;
    const ids = listPersonIds(index, list, env);
    const c = cacheOf(index);
    const unions = c.unions ??= unionsByPerson(data);
    const done = new Set(list.done ?? []);
    const s: ListSummary = { persons: ids.length, birthMin: null, birthMax: null, withPhoto: 0, withCitation: 0, withStory: 0, noCite: 0 };
    let left = 0;
    for (const id of ids) {
        const p = data.persons[id];
        if (!p) continue;
        const y = parseFlexDate(p.birthDate)?.year;
        if (typeof y === 'number') {
            if (s.birthMin === null || y < s.birthMin) s.birthMin = y;
            if (s.birthMax === null || y > s.birthMax) s.birthMax = y;
        }
        // A portrait on its way is the person's photo (spec 116 §5).
        if (p.photo || imageLoads.onItsWay(`person:${p.id}:photo`)) s.withPhoto++;
        if ((personEvidence(p, data, unions)?.sources ?? 0) > 0) s.withCitation++; else s.noCite++;
        if (personHasStory(data, p)) s.withStory++;
        if (!done.has(id)) left++;
    }
    if (list.checklist && !listIsAuto(list)) s.left = left;
    return s;
}

/** The lists a person is in (the person menu, the toast on delete). */
export function listsOfPerson(index: LineageIndex, id: PersonId, env: ListEnv = {}): PersonList[] {
    return personListsOf(index.data).filter(l => listPersonIds(index, l, env).includes(id));
}

// ---------------------------------------------------------------------------
// Changes of one list (pure: each returns a new list; DataManager stores it)
// ---------------------------------------------------------------------------

function touched(list: PersonList, now: string): PersonList {
    return { ...list, updated: now };
}

/** People added by hand to a fixed list: at the end of its manual order, no longer "taken out". */
export function withPersonsAdded(list: PersonList, ids: readonly PersonId[], now: string): PersonList {
    if (listIsAuto(list)) return list;
    const personIds = [...(list.personIds ?? [])];
    const have = new Set(personIds);
    for (const id of ids) if (!have.has(id)) { have.add(id); personIds.push(id); }
    const next = touched({ ...list, personIds }, now);
    const removed = (list.removed ?? []).filter(id => !ids.includes(id));
    if (removed.length) next.removed = removed; else delete next.removed;
    return next;
}

/**
 * People taken out of a fixed list: "Add from the rule" and "Add from the
 * brief" do not bring them back (`removed` on a list with a rule, a brief or
 * the agent's proposals, spec 190 §7); they are no longer done, proposed nor
 * noted.
 */
export function withPersonsRemoved(list: PersonList, ids: readonly PersonId[], now: string): PersonList {
    if (listIsAuto(list)) return list;
    const drop = new Set<string>(ids);
    const next = touched({ ...list, personIds: (list.personIds ?? []).filter(id => !drop.has(id)) }, now);
    if (list.rule || list.custom || list.request || list.proposed?.length) {
        const removed = [...(list.removed ?? [])];
        for (const id of ids) if (!removed.includes(id) && list.personIds?.includes(id)) removed.push(id);
        if (removed.length) next.removed = removed;
    }
    const done = (list.done ?? []).filter(id => !drop.has(id));
    if (done.length) next.done = done; else delete next.done;
    const proposed = (list.proposed ?? []).filter(p => !drop.has(p.person));
    if (proposed.length) next.proposed = proposed; else delete next.proposed;
    const notes = (list.personNotes ?? []).filter(n => !drop.has(n.person));
    if (notes.length) next.personNotes = notes; else delete next.personNotes;
    return next;
}

/** "Add from the rule" (§7): the rule's people not in the list and not taken out, at the end in the list's order. */
export function withRuleFilled(index: LineageIndex, list: PersonList, now: string, env: ListEnv = {}): { list: PersonList; added: number } {
    if (listIsAuto(list) || (!list.rule && !list.custom)) return { list, added: 0 };
    const have = new Set<string>([...(list.personIds ?? []), ...(list.removed ?? [])]);
    const ruleIds = list.custom ? customPersonIds(index, list.custom, env, list.id) : rulePersonIds(index, list.rule!, env);
    const fresh = ruleIds.filter(id => !have.has(id));
    if (!fresh.length) return { list, added: 0 };
    const ordered = sortListIds(index, list, fresh, list.sort === 'manual' ? 'old' : list.sort, env);
    return { list: touched({ ...list, personIds: [...(list.personIds ?? []), ...ordered] }, now), added: ordered.length };
}

/** A person moved in a fixed list's manual order by `delta` places (clamped). */
export function withPersonMoved(list: PersonList, id: PersonId, delta: number, now: string): PersonList {
    if (listIsAuto(list) || !list.personIds) return list;
    const from = list.personIds.indexOf(id);
    if (from < 0 || !delta) return list;
    const to = Math.max(0, Math.min(list.personIds.length - 1, from + delta));
    if (to === from) return list;
    const personIds = list.personIds.slice();
    personIds.splice(from, 1);
    personIds.splice(to, 0, id);
    return touched({ ...list, personIds }, now);
}

/** A new manual order (drag and drop): `ids` first, in that order, the rest after them as they were. */
export function withManualOrder(list: PersonList, ids: readonly PersonId[], now: string): PersonList {
    if (listIsAuto(list)) return list;
    const have = new Set(list.personIds ?? []);
    const first = ids.filter(id => have.has(id));
    const rest = (list.personIds ?? []).filter(id => !first.includes(id));
    return touched({ ...list, personIds: [...first, ...rest], sort: 'manual' }, now);
}

/** Another order (an automatic list has no manual order); the manual order is kept for a return to it. */
export function withSort(list: PersonList, sort: PersonListSort, now: string): PersonList {
    if (list.sort === sort || (listIsAuto(list) && sort === 'manual')) return list;
    return touched({ ...list, sort }, now);
}

/** "Freeze" (§7): fixed with the people it has now, in its order now; the rule stays as its origin. */
export function withFrozen(index: LineageIndex, list: PersonList, now: string, env: ListEnv = {}): PersonList {
    if (!listIsAuto(list)) return list;
    const personIds = listPersonIds(index, list, env).slice();
    const next = touched({ ...list, dynamic: false, personIds, name: listDisplayName(list) }, now);
    if (list.custom) next.custom = { ...list.custom, auto: false };
    return next;
}

/** The rule's people of a fixed list with a rule (none without one). */
function fixedRuleIds(index: LineageIndex, list: PersonList, env: ListEnv): PersonId[] {
    if (list.custom) return customPersonIds(index, { v: 1, root: list.custom.root }, env, list.id);
    return list.rule ? rulePersonIds(index, list.rule, env) : [];
}

/**
 * What "Keep by the rule" (spec 136 §10) drops from a fixed list: the people
 * added by hand (in the list, not found by the rule), those taken out and
 * the manual order. Null when the list cannot be kept by its rule (automatic,
 * no rule, or a checklist).
 */
export function keptByRuleLoss(index: LineageIndex, list: PersonList, env: ListEnv = {}): { added: number; removed: number; manual: boolean } | null {
    if (listIsAuto(list) || (!list.rule && !list.custom) || list.checklist) return null;
    const found = new Set<string>(fixedRuleIds(index, list, env));
    const added = (list.personIds ?? []).filter(id => !found.has(id)).length;
    return { added, removed: list.removed?.length ?? 0, manual: list.sort === 'manual' };
}

/**
 * "Keep by the rule" (§10): a fixed list with a rule becomes automatic again –
 * `dynamic` (a one-condition rule) or `custom.auto`; what was taken out, done
 * and the checklist go, a manual order becomes "oldest first". A custom
 * rule's stored people are the rule's now (older apps read them). A
 * checklist is not switched (it is switched off first).
 */
export function withKeptByRule(index: LineageIndex, list: PersonList, now: string, env: ListEnv = {}): PersonList {
    if (!keptByRuleLoss(index, list, env)) return list;
    const next = touched({ ...list, name: listDisplayName(list) }, now);
    delete next.removed; delete next.done; delete next.checklist;
    if (next.sort === 'manual') next.sort = 'old';
    if (list.custom) {
        next.custom = { ...list.custom, auto: true };
        next.dynamic = false;
        next.personIds = [];
        next.personIds = listPersonIds(index, next, env).slice();
    } else {
        next.dynamic = true;
        delete next.personIds;
    }
    return next;
}

/** "Tick off done" on or off (a fixed list only); off keeps what is done for the next time. */
export function withChecklist(list: PersonList, on: boolean, now: string): PersonList {
    if (listIsAuto(list) || !!list.checklist === on) return list;
    const next = touched({ ...list }, now);
    if (on) next.checklist = true; else delete next.checklist;
    return next;
}

/** A person ticked off or back (a checklist only). */
export function withDoneToggled(list: PersonList, id: PersonId, now: string, done?: boolean): PersonList {
    if (!list.checklist || listIsAuto(list)) return list;
    const set = new Set(list.done ?? []);
    const want = done ?? !set.has(id);
    if (want === set.has(id)) return list;
    if (want) set.add(id); else set.delete(id);
    const next = touched({ ...list }, now);
    const order = (list.personIds ?? []).filter(x => set.has(x));
    if (order.length) next.done = order; else delete next.done;
    return next;
}

/** The person words of a toast: the shown name and gender (cs: přidán / přidána). */
export function personToastName(data: StromData, id: PersonId): { name: string; gender: Gender | undefined } {
    const p = data.persons[id];
    return { name: p ? shownName(p) : '?', gender: p?.gender };
}

// ---------------------------------------------------------------------------
// A list from the agent (spec 190)
// ---------------------------------------------------------------------------

/** The most words of a name taken from a brief (§2). */
export const DERIVED_NAME_WORDS = 6;

/**
 * A list's name taken from its brief (§2): the first sentence (up to a
 * line break, ".", "!", "?" ending a sentence, ";", a dash or "("), at
 * most six words, without the punctuation at its end; '' for an empty
 * brief. A full stop after a digit ("1. světové války") or before a
 * lower-case word ends no sentence.
 */
export function deriveListName(request: string): string {
    const text = request.normalize('NFC').trim();
    let end = text.length;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '\n' || c === '\r' || c === ';' || c === '(' || c === '\u2013' || c === '\u2014') { end = i; break; }
        // A hyphen standing alone between words is a dash too ("Soldiers - with a source").
        if (c === '-' && /\s/.test(text[i - 1] ?? '') && /\s/.test(text[i + 1] ?? '')) { end = i; break; }
        if (c === '.' || c === '!' || c === '?') {
            const next = text.slice(i + 1);
            if (c === '.' && /\d/.test(text[i - 1] ?? '')) continue;
            if (!next || /^\s+(?!\p{Ll})/u.test(next)) { end = i; break; }
        }
    }
    const words = text.slice(0, end).split(/\s+/).filter(Boolean).slice(0, DERIVED_NAME_WORDS);
    return words.join(' ').replace(/[\s.,;:!?\u2013\u2014-]+$/u, '');
}

/**
 * The birthplace most people of the tree have (§2, the place of an example
 * brief); ties: the one first in alphabetical order. Null when nobody has one.
 */
export function topBirthPlace(data: Pick<StromData, 'persons'>): string | null {
    const counts = new Map<string, number>();
    for (const p of Object.values(data.persons)) {
        const place = p.isPlaceholder ? '' : p.birthPlace?.trim();
        if (place) counts.set(place, (counts.get(place) ?? 0) + 1);
    }
    let best: string | null = null;
    let most = 0;
    for (const [place, n] of counts) {
        if (n > most || (n === most && best !== null && place.localeCompare(best) < 0)) { best = place; most = n; }
    }
    return best;
}

/** The people of a list the agent proposed and the person has not confirmed yet (§6). */
export function proposedSet(list: PersonList): Set<PersonId> {
    return new Set((list.proposed ?? []).map(p => p.person));
}

/** People the agent proposed, confirmed (§6): out of `proposed`, still in the list; none of them proposed = the list itself. */
export function withProposedConfirmed(list: PersonList, ids: readonly PersonId[], now: string): PersonList {
    if (!list.proposed?.length) return list;
    const drop = new Set<string>(ids);
    const proposed = list.proposed.filter(p => !drop.has(p.person));
    if (proposed.length === list.proposed.length) return list;
    const next = touched({ ...list }, now);
    if (proposed.length) next.proposed = proposed; else delete next.proposed;
    return next;
}

/**
 * "Put back in the list" (§7): a person taken out by hand back at the end of
 * the list, no longer taken out (confirmed: never proposed again). Not taken
 * out (or an automatic list) = the list itself.
 */
export function withPersonRestored(list: PersonList, id: PersonId, now: string): PersonList {
    if (listIsAuto(list) || !list.removed?.includes(id)) return list;
    const next = touched({ ...list }, now);
    const removed = list.removed.filter(x => x !== id);
    if (removed.length) next.removed = removed; else delete next.removed;
    if (!list.personIds?.includes(id)) next.personIds = [...(list.personIds ?? []), id];
    return next;
}

/**
 * A list's brief written or changed (§2 "Save only"; the text as kept by
 * cleanListRequestText): `at` now, the open task kept. An empty text or the
 * same text = the list itself.
 */
export function withListRequest(list: PersonList, text: string, now: string): PersonList {
    const clean = cleanListRequestText(text);
    if (!clean || clean === list.request?.text) return list;
    return touched({ ...list, request: { text: clean, at: now, ...(list.request?.task ? { task: list.request.task } : {}) } }, now);
}

/**
 * What a copy of a list keeps of the agent's work (§11): the brief without a
 * task, given now; no proposals (the copy's people are confirmed); the people
 * taken out by hand stay taken out. Mutates and returns `copy`.
 */
export function copyAgentWork(copy: PersonList, now: string): PersonList {
    if (copy.request) copy.request = { text: copy.request.text, at: now };
    delete copy.proposed;
    return copy;
}
