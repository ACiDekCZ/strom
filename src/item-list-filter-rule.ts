/**
 * "Save filter as a list…" (spec 202 §7): the filter of the Materials or Houses window as a rule of a list. The rule
 * gives exactly the items the filter shows: every part's condition is worked out and compared with what the part takes,
 * then the whole; a part no condition says is named, never left out. No image is read here.
 */

import { evalItemNode, itemCondNeed, itemRuleKnown, type HouseCond } from './item-list-rules.js';
import { mediaFactsNow, type MediaCond } from './item-list-rules-media.js';
import { houseInView, type HousesFilter, type HousesView, type HousesViewSet } from './houses-view.js';
import type { TreeHouse } from './houses.js';
import { emptyFilters, narrowing, passesFilters, type OverviewFilters } from './materials-overview.js';
import type { MaterialItem } from './materials.js';
import { condMissing, housesOf } from './person-list-rules.js';
import type { LineageIndex } from './lineage.js';
import type { RuleCond, RuleGroup } from './types.js';

/** The most files a filter by files (a batch with nothing new) is saved with, each a condition of its own. */
export const FILTER_FILES_MAX = 50;

export type MaterialsFilterPart =
    | 'files' | 'person' | 'house' | 'kind' | 'batch' | 'list' | 'noPerson'
    | 'search' | 'hidden' | 'noTitle' | 'noSource' | 'inTree' | 'onlyArchive' | 'left' | 'noSort';

export type HousesFilterPart = 'line' | 'town' | 'history' | 'search' | 'ancestors' | 'researched' | 'family';

/**
 * A filter as a rule. `cannot`: parts no condition says; `differs`: parts whose condition would give other items here;
 * `unknown`: the files are not all known now, so nothing can be compared.
 */
export type FilterRule<P> =
    | { ok: true; root: RuleGroup; parts: P[] }
    | { ok: false; why: 'cannot' | 'differs' | 'unknown'; parts: P[] };

const all = (items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every(x => b.has(x));

/** One part: its condition (null: none can be made) and what of the window it takes. */
interface Part<P> { part: P; node: RuleCond | RuleGroup | null; shows: () => ReadonlySet<string> }

/** The parts put together, when each and all of them give what the filter shows. `gives`: what a rule gives, named as `shows` does. */
function ruleOf<P>(index: LineageIndex, parts: readonly Part<P>[], shown: () => ReadonlySet<string>, gives: (root: RuleGroup) => ReadonlySet<string>): FilterRule<P> {
    const right = ({ node, shows }: Part<P>): boolean => {
        if (!node) return false;
        const conds = node.t === 'group' ? node.items as RuleCond[] : [node];
        if (conds.some(c => itemCondNeed(c as HouseCond | MediaCond) || condMissing(index, c))) return false;
        return same(gives(node.t === 'group' ? node : all([node])), shows());
    };
    const wrong = parts.filter(p => !right(p)).map(p => p.part);
    if (wrong.length) return { ok: false, why: 'differs', parts: wrong };
    const root: RuleGroup = { t: 'group', op: 'all', items: parts.map(p => p.node!) };
    if (!same(gives(root), shown())) return { ok: false, why: 'differs', parts: parts.map(p => p.part) };
    return { ok: true, root, parts: parts.map(p => p.part) };
}

// ==================== MATERIALS ====================

/** The Materials window has a filter that could be a list (showing hidden files is one: it changes what is shown). */
export function materialsFilterOn(f: OverviewFilters): boolean {
    return narrowing(f) || f.showHidden;
}

/** The filter of the Materials window over its items as a rule; null: no filter is on. `personName`, `batchName`, `houseName`, `listName`: the names kept in the conditions. */
export function materialsFilterRule(index: LineageIndex, f: OverviewFilters, items: readonly MaterialItem[],
    names: { person: (key: string) => string; batch: (id: string) => string; house: (id: string) => string; list: (id: string) => string }): FilterRule<MaterialsFilterPart> | null {
    if (!materialsFilterOn(f)) return null;
    const cannot = ([
        [!!f.files && f.files.length > FILTER_FILES_MAX, 'files'], [f.showHidden, 'hidden'], [f.noTitle, 'noTitle'], [f.noSource, 'noSource'],
        [f.where === 'tree', 'inTree'], [f.where === 'archive', 'onlyArchive'], [f.left, 'left'], [!!f.noSort, 'noSort'],
    ] as const).flatMap(([on, part]) => (on ? [part] : []));
    if (cannot.length) return { ok: false, why: 'cannot', parts: cannot };

    const facts = mediaFactsNow(index.data);
    if (!facts) return { ok: false, why: 'unknown', parts: [] };
    // Two files with the same content are one row of a list.
    const content = new Map(facts.files.map(x => [x.id, x.sha ?? x.id]));
    const contents = (ids: Iterable<string>): Set<string> => new Set([...ids].map(id => content.get(id) ?? id));
    const shows = (some: Partial<OverviewFilters>) => (): Set<string> => {
        const only = { ...emptyFilters(), ...some };
        return contents(items.filter(i => passesFilters(i, only)).map(i => i.key));
    };
    const parts: Part<MaterialsFilterPart>[] = [];
    if (f.files?.length) {
        const of = new Set(f.files);
        const files = facts.files.filter(x => !x.hidden && x.file && of.has(x.file));
        parts.push({
            part: 'files', shows: shows({ files: f.files }),
            node: files.length ? {
                t: 'group', op: 'any', items: files.map(({ sha, att, file, name }): RuleCond =>
                    ({ t: 'cond', c: 'mItem', p: { ...(sha ? { sha } : {}), ...(att ? { att } : {}), ...(file ? { file } : {}), name } })),
            } : null,
        });
    }
    if (f.person) {
        const person = Object.values(index.data.persons).find(p => !p.isPlaceholder && facts.personKey(p) === f.person);
        parts.push({
            part: 'person', shows: shows({ person: f.person }),
            node: person ? { t: 'cond', c: 'mPeople', p: { by: 'person', personId: person.id, personName: names.person(f.person) } } : null,
        });
    }
    if (f.house) {
        parts.push({
            part: 'house', shows: shows({ house: f.house, houseKeys: f.houseKeys ?? null }),
            node: { t: 'cond', c: 'mHouse', p: f.house === 'any' ? { by: 'any' } : { by: 'house', house: f.house, houseName: names.house(f.house) } },
        });
    }
    if (f.kinds.length) parts.push({ part: 'kind', shows: shows({ kinds: f.kinds }), node: { t: 'cond', c: 'mKind', p: { kinds: [...f.kinds] } } });
    if (f.batch) parts.push({ part: 'batch', shows: shows({ batch: f.batch }), node: { t: 'cond', c: 'mBatch', p: { batch: f.batch, batchName: names.batch(f.batch) } } });
    if (f.list) {
        parts.push({ part: 'list', shows: shows({ list: f.list, listKeys: f.listKeys ?? null }), node: { t: 'cond', c: 'mList', p: { listId: f.list, listName: names.list(f.list) } } });
    }
    if (f.noPerson) parts.push({ part: 'noPerson', shows: shows({ noPerson: true }), node: { t: 'cond', c: 'mNoPerson', p: {} } });
    if (f.query.trim()) parts.push({ part: 'search', shows: shows({ query: f.query }), node: { t: 'cond', c: 'mText', p: { query: f.query.trim() } } });

    // A rule through a list may need more than the files (the houses the research tells of).
    if (parts.some(p => p.node && !itemRuleKnown(index, p.node.t === 'group' ? p.node : all([p.node])))) return { ok: false, why: 'unknown', parts: [] };
    return ruleOf(index, parts, shows(f), root => contents(evalItemNode(index, root)));
}

// ==================== HOUSES ====================

/** What the Houses window shows and why: its filter with the chips that work now, its view and the people of it. */
export interface HousesShown {
    filter: Pick<HousesFilter, 'query' | 'onlyHistory' | 'researched' | 'family' | 'town'>;
    view: HousesView;
    viewSet: HousesViewSet;
}

/** Something besides the window's first view (the ancestors' houses) narrows it. */
export function housesFilterChosen({ filter: f, view }: Pick<HousesShown, 'filter' | 'view'>): boolean {
    return !!(f.query.trim() || f.onlyHistory || f.researched || f.family || f.town) || view.kind === 'line' || view.kind === 'home';
}

/** The filter of the Houses window as a rule; null: every house is shown. `names`: what the conditions keep. */
export function housesFilterRule(index: LineageIndex, shown: HousesShown, names: { line: (id: string) => string }): FilterRule<HousesFilterPart> | null {
    const { filter: f, view, viewSet } = shown;
    if (view.kind === 'all' && !housesFilterChosen(shown)) return null;
    const cannot = ([
        [view.kind === 'ancestors' || view.kind === 'home', 'ancestors'], [!!f.researched, 'researched'], [!!f.family, 'family'], [!!f.query.trim(), 'search'],
    ] as const).flatMap(([on, part]) => (on ? [part] : []));
    if (cannot.length) return { ok: false, why: 'cannot', parts: cannot };

    const houses = housesOf(index).list;
    const those = (test: (h: TreeHouse) => boolean) => (): Set<string> => new Set(houses.filter(test).map(h => h.id));
    const inView = (h: TreeHouse): boolean => houseInView(h, view, viewSet);
    const inTown = (h: TreeHouse): boolean => !f.town || h.townKey === f.town;
    const parts: Part<HousesFilterPart>[] = [];
    if (view.kind === 'line') {
        parts.push({ part: 'line', shows: those(inView), node: { t: 'cond', c: 'hPeople', p: { by: 'line', directionId: view.lineId, lineName: names.line(view.lineId) } } });
    }
    if (f.town) {
        const name = houses.find(inTown)?.ref.town;
        parts.push({ part: 'town', shows: those(inTown), node: name ? { t: 'cond', c: 'hNear', p: { placeKey: f.town, placeName: name, km: 0 } } : null });
    }
    if (f.onlyHistory) parts.push({ part: 'history', shows: those(h => h.overThreshold), node: { t: 'cond', c: 'hHistory', p: {} } });
    return ruleOf(index, parts, those(h => inView(h) && inTown(h) && (!f.onlyHistory || h.overThreshold)), root => evalItemNode(index, root));
}
