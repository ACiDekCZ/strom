/**
 * Lists of people in an output that goes without the lists of houses and files (spec 202 K3.3). A rule that leads to
 * one of those (directly or through another list of people) would find nothing there, so its list goes out as a fixed
 * one: the people it has now, no rule, and nowhere the name of the list that stayed home. Every other list of people
 * goes as it is, with its rule.
 */

import { isItemList, isPeopleList } from './list-kinds.js';
import { buildLineages } from './lineage.js';
import { ruleListRefs } from './person-list-rules.js';
import { listDisplayName, listPersonIds } from './person-lists.js';
import { suggestListName } from './person-lists-data.js';
import { getStringsForLang } from './strings.js';
import type { PersonList, RuleCondName, RuleNode, StromData } from './types.js';

/** The conditions on people that name a list of houses or files, whether the tree still has it or not. */
const ITEM_LIST_CONDS: ReadonlySet<string> = new Set<RuleCondName>(['livedInHouseList']);

const asksItemList = (node: RuleNode): boolean => (node.t === 'group' ? node.items.some(asksItemList) : ITEM_LIST_CONDS.has(node.c));

/** Every string in a rule this app cannot read, with the key it is under. */
function* textsOf(value: unknown, key = ''): Generator<[string, string]> {
    if (typeof value === 'string') yield [key, value];
    else if (Array.isArray(value)) for (const v of value) yield* textsOf(v, key);
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* textsOf(v, k);
}

/** The ids of the lists of people whose rule leads to a list of houses or files, also through other lists. */
export function listsLeadingToItems(lists: readonly PersonList[]): Set<string> {
    const byId = new Map(lists.map(l => [l.id, l]));
    const isItems = (id: string): boolean => { const l = byId.get(id); return !!l && !isPeopleList(l); };
    const refs = new Map<string, string[]>();
    const out = new Set<string>();
    for (const l of lists) {
        if (!isPeopleList(l)) continue;
        let to: string[] = [];
        let leads = false;
        // A rule without its conditions never comes from a loaded tree; it is searched as one that cannot be read.
        if (l.custom?.root) {
            to = ruleListRefs(l.custom.root);
            leads = asksItemList(l.custom.root);
        } else if (l.custom ?? l.customUnknown) {
            const texts = [...textsOf(l.custom ?? l.customUnknown)];
            to = texts.map(([, v]) => v).filter(v => byId.has(v));
            // A list it names and the tree has not: of which kind is not known, so it counts as one that stays home.
            leads = texts.some(([k, v]) => (k === 'c' && ITEM_LIST_CONDS.has(v)) || (k === 'listId' && !!v && !byId.has(v)));
        }
        if (to.length) refs.set(l.id, to);
        if (leads || to.some(isItems)) out.add(l.id);
    }
    for (let grew = out.size > 0; grew;) {
        grew = false;
        for (const [id, to] of refs) if (!out.has(id) && to.some(t => out.has(t))) { out.add(id); grew = true; }
    }
    return out;
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A list's shown name as it may go out: one made from the rule names the list of houses ("lived in a house of the list
 * Mills"), so only its condition stays ("lived in the house"). A name written by hand is left as it was written.
 */
export function listNameOut(list: PersonList, lists: readonly PersonList[]): string {
    let name = listDisplayName(list) || list.name;
    const known = new Set(lists.filter(isItemList).map(l => l.name));
    for (const [k, v] of textsOf(list.custom ?? list.customUnknown)) if (k === 'listName') known.add(v);
    const names = [...known].filter(Boolean).sort((a, b) => b.length - a.length);
    for (const lang of ['en', 'cs', 'de', 'pl'] as const) {
        const t = getStringsForLang(lang).lists.rules;
        const [before] = t.say.livedInHouseList('\u0000', null).split('\u0000');
        const short = (said: string): string => {
            const cond = t.cond.livedInHouseList;
            return said[0] === said[0]!.toLowerCase() ? cond[0]!.toLowerCase() + cond.slice(1) : cond;
        };
        for (const n of names) name = name.replace(new RegExp(escaped(before + n) + '(?![\\p{L}\\p{N}])', 'giu'), short);
        // Named after a list renamed since: where its old name ends is not known, so nothing after it stays.
        name = name.replace(new RegExp(escaped(before) + '.*$', 'isu'), short);
    }
    return name;
}

/**
 * `data` with every list of people that leads to a list of houses or files fixed with the people it has now (worked
 * out here, not the ones stored with it) and without its rule; the same object when there is none.
 */
export function withListsPinned(data: StromData): StromData {
    const lists = data.personLists;
    if (!lists?.some(l => l.custom || l.customUnknown)) return data;
    const leading = listsLeadingToItems(lists);
    if (!leading.size) return data;
    // Not the index kept by the object: the open tree changes in place.
    const index = lists.some(l => leading.has(l.id) && l.custom?.auto) ? buildLineages(data) : null;
    const out = lists.slice();
    lists.forEach((l, i) => {
        if (!leading.has(l.id)) return;
        const { custom, customUnknown: _unknown, rule: _rule, origin, ...rest } = l;
        const personIds = custom?.auto ? listPersonIds(index!, l, { out: true }).slice() : l.personIds ?? [];
        const name = listNameOut(l, lists);
        out[i] = {
            ...rest, dynamic: false, personIds,
            name: name === (listDisplayName(l) || l.name) ? l.name : suggestListName(out.filter(isPeopleList), name, l.id, listDisplayName),
            // The template a list was made from tells its rule.
            ...(origin && origin.by !== 'template' ? { origin } : {}),
        };
    });
    return { ...data, personLists: out };
}

/** What a rule and its people are made of: never taken from someone who got the list fixed. */
const RULE_FIELDS = ['rule', 'custom', 'customUnknown', 'dynamic', 'origin'] as const;
const AUTO_FIELDS = ['personIds', 'removed', 'sort', 'checklist', 'done', 'personNotes', 'proposed'] as const;

/**
 * The lists after someone's changes were taken in (`next`), the ones that went out fixed with the rule they have here
 * (`own`): an automatic one with its people and order too. Its name, highlight and deletion are taken as any other's.
 */
export function withPinnedRulesKept(own: readonly PersonList[] | undefined, next: Record<string, PersonList>): Record<string, PersonList> {
    if (!own?.length) return next;
    const leading = listsLeadingToItems(own);
    if (!leading.size) return next;
    const out = { ...next };
    for (const l of own) {
        if (!leading.has(l.id) || !out[l.id]) continue;
        const kept = { ...out[l.id] } as Record<string, unknown>;
        const mine = l as unknown as Record<string, unknown>;
        for (const k of [...RULE_FIELDS, ...(l.custom?.auto ? AUTO_FIELDS : [])]) {
            if (mine[k] === undefined) delete kept[k]; else kept[k] = mine[k];
        }
        // Nothing but the time differs: nothing was changed here.
        const same = JSON.stringify({ ...mine, updated: '' }) === JSON.stringify({ ...mine, ...kept, updated: '' }) && Object.keys(kept).every(k => k in mine);
        out[l.id] = same ? l : kept as unknown as PersonList;
    }
    return out;
}
