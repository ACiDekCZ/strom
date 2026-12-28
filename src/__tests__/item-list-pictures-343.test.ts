/**
 * An automatic list of houses that "have a picture" between two browsers of one research: portraits of houses are not
 * sent, so a browser without them must not make the list shorter, two browsers must not write it over each other in
 * turns, and a house whose picture was really taken away (or that no longer fits) still leaves.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { village } from './helpers/house-village-fixture.js';
import { appItemsChanged, gedcomListItems, mergeListsIn } from '../ged-lists.js';
import { NO_HOUSE_RESEARCH, evalItemRuleCounts, setHouseFactsSource, withItemFrozen, withItemKeptByRule, withItemSnapshot, withRuleSet } from '../item-list-rules.js';
import { listsWithPortraitsGone } from '../item-lists.js';
import type { ItemList } from '../list-kinds.js';
import { lineageIndexOf } from '../person-lists.js';
import type { CustomRule, HouseId, HouseUserData, PersonList, RuleCond, RuleGroup, StromData } from '../types.js';

const AT = '2026-06-01T10:00:00.000Z', LATER = '2026-06-02T10:00:00.000Z';
const B9 = 'belokamen|9', B16 = 'belokamen|16', M8 = 'mlynkovice|8';
const PICTURE = 'data:image/jpeg;base64,AA';
const cond = (c: string, p: object): RuleCond => ({ t: 'cond', c, p } as unknown as RuleCond);
const all = (...items: (RuleCond | RuleGroup)[]): RuleGroup => ({ t: 'group', op: 'all', items });
const any = (...items: (RuleCond | RuleGroup)[]): RuleGroup => ({ t: 'group', op: 'any', items });
const auto = (root: RuleGroup): CustomRule & { auto: boolean } => ({ v: 1, root, auto: true });
const pictured = cond('hHas', { what: 'portrait', have: true });
const inBelokamen = cond('hText', { query: 'belokamen' });

const houseList = (root: RuleGroup, houses: object[] = []): ItemList =>
    ({ id: 'pl-1', kind: 'houses', name: 'S obrázkem', dynamic: false, sort: 'place', updated: AT, personIds: [], houses, custom: auto(root) } as unknown as ItemList);
/** What an app before this one stored: the houses without a word on their pictures. */
const plain = (...ids: string[]): object[] => ids.map(house => ({ house, name: house }));

/** The research: the pictures it keeps, and the lists as last sent there. */
let stored: Set<HouseId>, online: boolean, sent: PersonList[];
beforeEach(() => {
    stored = new Set([B16 as HouseId]);
    online = true;
    setHouseFactsSource(() => (online ? { ...NO_HOUSE_RESEARCH, key: [...stored].join(), pictured: stored } : null));
});
afterEach(() => setHouseFactsSource(null));

/** One browser's tree: the portraits it has, and its lists. */
class Browser {
    data: StromData;
    constructor(portraits: string[], lists?: PersonList[]) {
        this.data = village();
        this.data.houses = Object.fromEntries(portraits.map(id => [id, { portrait: `${PICTURE}${id.length}` } as HouseUserData]));
        if (lists) this.data.personLists = structuredClone(lists);
    }
    save(): this {
        const index = lineageIndexOf({ ...this.data });
        this.data.personLists = this.data.personLists!.map(l => withItemSnapshot(index, l) ?? l);
        return this;
    }
    /** The research's version loaded; whether its lists brought anything. */
    load(): boolean {
        const merged = { ...this.data, ...mergeListsIn({ ...this.data, personLists: structuredClone(sent), appRecordsIn: { lists: true } }, this.data) };
        const news = appItemsChanged(merged, this.data);
        this.data = merged;
        this.save();
        return news;
    }
    /** Sends the lists; whether that changed them in the research. */
    send(): boolean {
        this.save();
        const was = JSON.stringify(sent);
        sent = gedcomListItems(this.data, { person: () => undefined, family: () => undefined, isTreeId: () => false }).map(i => JSON.parse(i.data!) as PersonList);
        return JSON.stringify(sent) !== was;
    }
    take(id: string, at = LATER): void {
        const houses = { ...this.data.houses };
        delete houses[id];
        this.data = { ...this.data, personLists: listsWithPortraitsGone(this.data.personLists, this.data.houses, houses, at), houses };
    }
    get list(): ItemList { return this.data.personLists![0] as ItemList; }
    get ids(): string[] { return this.list.houses!.map(h => h.house as string); }
}

const RULE = all(pictured);

describe('a browser without the portraits', () => {
    it('does not make the list of an older app shorter, and sends no change', () => {
        sent = [houseList(RULE, plain(B9, B16))];
        const b = new Browser([]);
        b.load();
        expect(b.ids).toEqual(expect.arrayContaining([B9, B16]));
        expect(b.ids).toHaveLength(2);
        sent = [houseList(RULE, b.list.houses)];
        expect(b.send()).toBe(false);
        expect(b.load()).toBe(false);
        expect(b.send()).toBe(false);
    });

    it('two browsers do not write the list over each other in turns', () => {
        const a = new Browser([B9, M8], [houseList(RULE)]);
        sent = [];
        expect(a.send()).toBe(true);
        const b = new Browser([]);
        b.load();
        expect(b.ids).toEqual(a.ids);
        expect(a.ids).toHaveLength(3);
        for (const one of [b, a, b, a]) {
            expect(one.load()).toBe(false);
            expect(one.send()).toBe(false);
        }
    });

    it('a portrait whose image is only a reference (its bytes elsewhere) counts as ever', () => {
        const a = new Browser([], [houseList(RULE, plain(B9))]);
        a.data.houses = { [B9]: { portrait: 'strom-img:0123456789abcdef' } as HouseUserData };
        expect(a.save().list.houses!.find(h => h.house === B9)!.pic).toBe(true);
    });

    it('shows the same number in the preview of the rule', () => {
        const b = new Browser([], [houseList(RULE, [{ house: B9, name: 'x', pic: true }])]).save();
        const count = (id?: string): number => evalItemRuleCounts(lineageIndexOf(b.data), RULE, {}, id).total;
        expect(count('pl-1')).toBe(b.ids.length);
        expect(count()).toBe(1);
    });
});

describe('a house that fits no more', () => {
    it('leaves when its portrait is taken away, in both browsers, and does not come back', () => {
        const a = new Browser([B9, M8], [houseList(RULE)]);
        sent = [];
        a.send();
        const b = new Browser([]);
        b.load();
        a.take(B9);
        a.save();
        expect(a.ids).toEqual([B16, M8]);
        // Not sent yet: the research's older version brings it not back.
        a.load();
        expect(a.ids).toEqual([B16, M8]);
        a.send();
        b.load();
        expect(b.ids).toEqual([B16, M8]);
        expect(b.send()).toBe(false);
        a.load();
        expect(a.send()).toBe(false);
    });

    it('leaves also when the portrait went while the research was away, from a list of an older app', () => {
        const a = new Browser([B9], [houseList(RULE, plain(B9, B16))]);
        online = false;
        a.take(B9);
        expect(a.save().ids).toEqual([B9, B16]);
        online = true;
        expect(a.save().ids).toEqual([B16]);
    });

    it('a portrait taken away here that another browser has: the list settles', () => {
        const a = new Browser([B9], [houseList(RULE)]), b = new Browser([B9], [houseList(RULE)]);
        sent = [];
        a.send(); b.load();
        a.take(B9); a.send(); b.load(); b.send(); a.load(); a.send(); b.load();
        expect(a.ids).toEqual(b.ids);
        for (const one of [a, b, a, b]) { one.load(); expect(one.send()).toBe(false); }
    });

    it('leaves when the research no longer keeps its picture', () => {
        const b = new Browser([], [houseList(RULE)]).save();
        expect(b.ids).toEqual([B16]);
        stored = new Set();
        expect(b.save().ids).toEqual([]);
    });

    it('leaves when another condition does not hold, or the rule is another', () => {
        const told = [{ house: B9, name: 'x', pic: true }, { house: M8, name: 'y', pic: true }, { house: B16, name: 'z', pic: false }];
        const b = new Browser([], [houseList(all(pictured, inBelokamen), told)]).save();
        expect(b.ids.sort()).toEqual([B16, B9].sort());
        const c = new Browser([], [houseList(RULE, told)]);
        const next = withRuleSet(lineageIndexOf(c.data), c.list, auto(all(pictured, inBelokamen)));
        expect(next.houses!.map(h => h.house).sort()).toEqual([B16, B9].sort());
    });

    it('a list by another rule says nothing of pictures when it begins to ask for them', () => {
        const b = new Browser([], [houseList(all(inBelokamen))]).save();
        expect(b.ids).toHaveLength(2);
        expect(withRuleSet(lineageIndexOf(b.data), b.list, auto(RULE)).houses!.map(h => h.house)).toEqual([B16]);
    });

    it('a house here by the other half of the rule only leaves with it', () => {
        const b = new Browser([], [houseList(any(pictured, inBelokamen))]).save();
        expect(b.ids).toHaveLength(2);
        expect(b.list.houses!.every(h => h.pic === false)).toBe(true);
        const c = new Browser([], [{ ...b.list, custom: auto(any(pictured, cond('hText', { query: 'mlynkovice' }))) } as PersonList]).save();
        expect(c.ids.sort()).toEqual([B16, M8].sort());
    });
});

describe('a list made shorter already', () => {
    it('is filled again by a browser with the portraits, then in the one that made it shorter', () => {
        sent = [houseList(RULE, plain(B16))];
        const short = new Browser([], sent), a = new Browser([B9, M8]);
        short.save();
        expect(short.ids).toEqual([B16]);
        a.load();
        expect(a.ids).toHaveLength(3);
        a.send();
        expect(short.load()).toBe(true);
        expect(short.ids).toEqual(a.ids);
        expect(short.send()).toBe(false);
    });
});

describe('other lists', () => {
    it('frozen and kept by the rule again keep the houses; a list by hand and one by another rule are as they were', () => {
        const b = new Browser([], [houseList(RULE, [{ house: B9, name: 'x', pic: true }])]).save();
        const index = lineageIndexOf(b.data);
        const frozen = withItemFrozen(index, b.list);
        expect(frozen.houses!.map(h => h.house)).toEqual(b.ids);
        expect(withItemKeptByRule(index, frozen).houses!.map(h => h.house)).toEqual(b.ids);
        const text = new Browser([], [houseList(all(inBelokamen))]).save();
        expect(text.list.houses!.some(h => 'pic' in h)).toBe(false);
        const { custom: _custom, ...fixed } = houseList(RULE, plain(B9, M8));
        const hand = new Browser([B9], [fixed as unknown as PersonList]);
        hand.take(B9);
        expect(hand.save().list).toEqual(fixed);
    });
});
