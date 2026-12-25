/** spec 202: automatic lists of houses — the conditions, counts, links to lists of people, loops, the stored content, words. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CustomRule, HouseId, PersonId, PersonList, RuleCond, RuleGroup, StromData } from '../types.js';
import { village } from './helpers/house-village-fixture.js';
import { lineageIndexOf, listPersonIds } from '../person-lists.js';
import { evalNode, listCycle, listUsedBy, ruleIssues } from '../person-list-rules.js';
import { evalItemNode, evalItemRuleCounts, itemCustomLabel, itemRuleKnown, liveItemList, setHouseFactsSource, withItemFrozen, withItemRuleFilled, withItemSnapshot } from '../item-list-rules.js';
import { sanitizeCustomRule, sanitizePersonLists } from '../person-lists-data.js';
import type { ItemList } from '../list-kinds.js';
import { setLanguage } from '../strings.js';

const cond = (c: RuleCond['c'], p: object, not = false): RuleCond => ({ t: 'cond', c, p, ...(not ? { not: true } : {}) } as RuleCond);
const all = (...items: RuleCond[]): RuleGroup => ({ t: 'group', op: 'all', items });
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const list = (id: string, kind: 'people' | 'houses', root: RuleGroup, more: object = {}): PersonList =>
    ({ id, name: id, ...(kind === 'houses' ? { kind, houses: [] } : { personIds: [] }), sort: kind === 'houses' ? 'place' : 'manual', custom: auto(root), created: 1, updated: 1, ...more } as unknown as PersonList);
const tree = (lists: PersonList[] = []): StromData => ({ ...village(), personLists: lists } as StromData);
const ids = (s: ReadonlySet<HouseId>): string[] => [...s].sort();
const person = (id: string, more: object = {}): RuleCond => cond('hPeople', { by: 'person', personId: id, personName: id, ...more });

describe('rules of lists of houses (spec 202)', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-06-15T10:00:00Z')); });
    afterEach(() => { vi.useRealTimers(); setLanguage('cs'); setHouseFactsSource(null); });

    it('each condition gives the houses it says', () => {
        const ix = lineageIndexOf(tree());
        const get = (c: RuleCond): string[] => ids(evalItemNode(ix, c));
        const every = get(cond('hCount', { what: 'persons', cmp: 'min', n: 0 }));
        expect({
            every, hostivit: get(person('hostivit')), late: get(person('hostivit', { years: { from: 1990 } })),
            married: get(cond('hMarriedIn', {})), marriedLate: get(cond('hMarriedIn', { years: { from: 1850 } })), history: get(cond('hHistory', {})),
            item: get(cond('hItem', { house: 'belokamen|16', houseName: '' })), text: get(cond('hText', { query: 'belokamen 9' })),
            near: get(cond('hNear', { placeKey: 'belokamen', placeName: 'Bělokamen', km: 0 })), later: get(cond('hYears', { from: 1990 })),
        }).toMatchSnapshot();
        expect(every.length).toBeGreaterThan(get(cond('hHistory', {})).length - 1);
        expect(get(cond('hHas', { what: 'location', have: true })).length + get(cond('hHas', { what: 'location', have: false })).length).toBe(every.length);
    });

    it('groups: "all", "except" and the counts of the preview', () => {
        const ix = lineageIndexOf(tree());
        const root = all(cond('hHistory', {}), cond('hItem', { house: 'belokamen|16', houseName: '' }, true));
        const out = ids(evalItemNode(ix, root));
        expect(out).toEqual(ids(evalItemNode(ix, cond('hHistory', {}))).filter(h => h !== 'belokamen|16'));
        expect(evalItemRuleCounts(ix, root).total).toBe(out.length);
    });

    it('lists of people and of houses lead to each other, and a loop over the kinds is found and ends', () => {
        const people = list('p', 'people', all(cond('family', { personId: 'hostivit', preset: 'close' })), { custom: undefined, personIds: ['hostivit'] });
        const houses = list('h', 'houses', all(cond('hPeople', { by: 'list', listId: 'p', listName: 'p' })));
        const data = tree([people, houses]);
        const ix = lineageIndexOf(data);
        const live = liveItemList(ix, houses as ItemList).houses!.map(h => h.house).sort();
        expect(live).toEqual(ids(evalItemNode(ix, person('hostivit'))));
        expect(live.length).toBeGreaterThan(0);
        expect(evalNode(ix, cond('livedInHouseList', { listId: 'h', listName: 'h' })).has('hostivit' as PersonId)).toBe(true);
        const back = all(cond('livedInHouseList', { listId: 'h', listName: 'h' }));
        expect(listCycle([people, houses], 'p', 'h')).not.toBeNull();
        expect(ruleIssues(back, { lists: [people, houses], listId: 'p' }).map(i => i.kind)).toContain('cycle');
        expect(listUsedBy([people, houses], 'p').map(l => l.id)).toEqual(['h']);
        const loop = tree([list('p', 'people', back), houses]);
        const lx = lineageIndexOf(loop);
        expect(listPersonIds(lx, loop.personLists![0])).toEqual([]);
        expect(liveItemList(lx, loop.personLists![1] as ItemList).houses).toEqual([]);
    });

    it('what only the research knows: the last content stays while it is not known', () => {
        const kept = [{ house: 'belokamen|9' as HouseId, name: 'x' }];
        const l = list('h', 'houses', all(cond('hHas', { what: 'story', have: true })), { houses: kept });
        const data = tree([l]);
        const ix = lineageIndexOf(data);
        expect(itemRuleKnown(ix, l.custom!)).toBe(false);
        expect(withItemSnapshot(ix, l)).toBeNull();
        expect(liveItemList(ix, l as ItemList).houses).toEqual(kept);
        setHouseFactsSource(() => ({ key: 'a', story: new Set(['belokamen|16' as HouseId]), research: new Set() }));
        expect(liveItemList(ix, l as ItemList).houses!.map(h => h.house)).toEqual(['belokamen|16']);
    });

    it('stored content is written only when it differs; frozen keeps it with the rule, and the rule adds what is missing', () => {
        const l = list('h', 'houses', all(cond('hHistory', {})));
        const ix = lineageIndexOf(tree([l]));
        const snap = withItemSnapshot(ix, l)!;
        expect((snap as ItemList).houses!.length).toBeGreaterThan(0);
        expect(snap.updated).toBe(l.updated);
        expect(withItemSnapshot(ix, snap)).toBeNull();
        const frozen = withItemFrozen(ix, l as ItemList);
        expect(frozen.custom!.auto).toBe(false);
        expect(frozen.houses).toEqual((snap as ItemList).houses);
        const filled = withItemRuleFilled(ix, { ...frozen, houses: frozen.houses!.slice(1) })!;
        expect(filled.added).toBe(1);
    });

    it('a rule is read by its kind: a condition of the other kind is not taken, an unreadable rule is kept as it came', () => {
        expect(sanitizeCustomRule(auto(all(cond('hHistory', {}))), 'houses')).toBeTruthy();
        const wrong = { v: 1, auto: true, root: { t: 'group', op: 'all', items: [{ t: 'cond', c: 'hFuture', p: { a: 1 } }] } };
        const raw = { ...list('h', 'houses', all()), houses: [{ house: 'belokamen|9', name: 'x' }], custom: wrong };
        const [read] = sanitizePersonLists([raw])!;
        expect(read.custom).toBeUndefined();
        expect(read.customUnknown).toEqual(wrong);
        expect((read as ItemList).houses).toHaveLength(1);
        const ok = { ...list('h', 'houses', all(cond('hYears', { from: 1800, to: 1850 }))) };
        const [again] = sanitizePersonLists(JSON.parse(JSON.stringify([ok])))!;
        expect(again.custom).toEqual(ok.custom);
    });

    it('in words, in every language', () => {
        const ix = lineageIndexOf(tree());
        const root = all(cond('hPeople', { by: 'rod', rodIds: [], rodName: 'Hejl', min: 2, years: { from: 1800, to: 1850 } }), cond('hHas', { what: 'portrait', have: true }), cond('hHistory', {}, true));
        const said: Record<string, string> = {};
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) { setLanguage(lang); said[lang] = itemCustomLabel(root, ix); }
        expect(said).toMatchSnapshot();
        const except: Record<string, string[]> = {};
        const excepts = [person('hostivit'), cond('hMarriedIn', {}), cond('hHas', { what: 'portrait', have: false }), cond('hCount', { what: 'persons', cmp: 'min', n: 2 }), cond('hYears', { from: 1800 })];
        for (const lang of ['en', 'cs', 'de', 'pl'] as const) { setLanguage(lang); except[lang] = excepts.map(c => itemCustomLabel(all(cond('hHistory', {}), { ...c, not: true } as RuleCond), ix)); }
        expect(except).toMatchSnapshot();
    });
});
