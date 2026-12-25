/**
 * The editors of the house conditions. "Lived in the house" (spec 030 §15), next to "Place and
 * surroundings": the house (the tree's houses by town and number, with their
 * people, with a search), the years "from – to" (both may stay empty), and
 * under them the preview of the people it takes in. Offered only when the
 * tree has a house. Spec 145 T9 §4: "Has a house" (no parameters), "Lived in
 * a house with history" (the years) and "Married into a house" (any house or
 * one, with the people who married into it, and the years).
 */

import { strings } from '../strings.js';
import type { RuleCond, RuleParamsMap, RuleYears } from '../types.js';
import { condMissing, evalNode, hasHouseIds, listCycle, livedInHouseIds, marriedIntoHouseIds, ruleHouseChoices, ruleHouseOf, ruleMarriedHouseChoices, yearsText } from '../person-list-rules.js';
import { houseTitle } from '../houses.js';
import { DataManager } from '../data.js';
import { houseListPick, houseListRows } from './item-list-rule-houses.js';
import { ctlPick, escHtml, readYears, registerRuleCondEditor, yearsFieldsHtml, type RuleEditorCtx, type RulePickRow } from './person-list-rule-editors.js';

type Lived = RuleParamsMap['livedInHouse'];
type LivedCond = Extract<RuleCond, { c: 'livedInHouse' | 'livedInHouseList' }>;

/** The houses to choose from, and (spec 202) over them the lists of houses; the choice makes the one condition the other, the years stay. */
function pickLivedHouse(cond: LivedCond, el: HTMLElement, ctx: RuleEditorCtx): void {
    const t = strings.lists.rules;
    const { years } = cond.p;
    const chosen = cond.c === 'livedInHouse' ? cond.p.house : `list:${cond.p.listId}`;
    const lists = houseListRows(ctx, cond.c === 'livedInHouseList' ? cond.p.listId : '', id => `list:${id}`);
    if (lists.length) lists[0]!.head = t.pick.fromHouseList;
    const rows: RulePickRow[] = [...lists, ...ruleHouseChoices(ctx.index).map((h, i): RulePickRow => ({
        id: h.id, label: h.name, value: strings.lists.persons(h.persons), checked: h.id === chosen,
        ...(lists.length && i === 0 ? { head: t.pick.oneHouse } : {}),
    }))];
    ctx.menu(el, t.cond.livedInHouse, rows, (id) => {
        const row = rows.find(r => r.id === id);
        if (!row || id === chosen) return;
        const p = id.startsWith('list:') ? { listId: id.slice(5), listName: row.label } : { house: id, houseName: row.label };
        ctx.update({ t: 'cond', c: 'listId' in p ? 'livedInHouseList' : 'livedInHouse', p: { ...p, ...(years ? { years } : {}) } } as RuleCond);
    }, { wide: true, search: t.pick.search });
}

/** The condition's parameters with the years typed (none when both ends are empty). */
export function withYears(p: Lived, years: RuleYears): Lived {
    const next: Lived = { house: p.house, houseName: p.houseName };
    if (years.from !== undefined || years.to !== undefined) next.years = years;
    return next;
}

registerRuleCondEditor('livedInHouse', {
    group: 'c', order: 1,
    available: index => ruleHouseChoices(index).length > 0,
    create: () => ({ house: '', houseName: '' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const I = strings.houses.integration;
        const p = cond.p;
        const house = ruleHouseOf(ctx.index, p.house);
        const gone = !!condMissing(ctx.index, cond);
        const name = house ? houseTitle(house) : p.houseName || p.house;
        return ctlPick(ctx, 'place', t.cond.livedInHouse, p.house ? name : t.pick.choose, !p.house, '', gone)
            + `<span class="plr-u">${escHtml(I.ruleYears)}</span>`
            + yearsFieldsHtml(p.years ?? {}, ctx);
    },
    change: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? withYears(cond.p, y) : null;
    },
    input: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? withYears(cond.p, y) : null;
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc === 'place') pickLivedHouse(cond, el, ctx);
    },
    hint: (cond, ctx) => cond.p.house && ruleHouseOf(ctx.index, cond.p.house)
        ? strings.houses.integration.rulePreview(livedInHouseIds(ctx.index, cond.p).size)
        : '',
    firstControl: 'place',
    openOnAdd: true,
});

const hasHouses = (index: Parameters<typeof ruleHouseChoices>[0]): boolean => ruleHouseChoices(index).length > 0;

/** The years of a condition as typed (none when both ends are empty). */
function typedYears<P extends { years?: RuleYears }>(p: P, years: RuleYears): P {
    const { years: _old, ...rest } = p;
    return (years.from !== undefined || years.to !== undefined ? { ...rest, years } : rest) as P;
}

// "Lived in the house" of any house of a list (spec 202): the same row with a list chosen in it, not a row of the catalog.
registerRuleCondEditor('livedInHouseList', {
    group: 'c', order: 1,
    under: 'livedInHouse',
    create: () => ({ listId: '', listName: '' }),
    // The control is the house's one (its key), so the focus stays on it when the choice changes the condition.
    paramsHtml: (cond, ctx) => houseListPick({ ...ctx, key: name => ctx.key(name === 'list' ? 'place' : name) }, cond.p.listId, cond.p.listName, strings.lists.rules.pick.houseList)
        + `<span class="plr-u">${escHtml(strings.houses.integration.ruleYears)}</span>`
        + yearsFieldsHtml(cond.p.years ?? {}, ctx),
    change: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    input: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc === 'list') pickLivedHouse(cond, el, ctx);
    },
    hint: (cond, ctx) => {
        const { listId } = cond.p;
        // A loop is said under the row instead; a missing list by its control.
        if (!listId || condMissing(ctx.index, cond) || (ctx.listId && listCycle(DataManager.getAllLists(), ctx.listId, listId))) return '';
        return strings.houses.integration.rulePreview(evalNode(ctx.index, cond).size);
    },
    firstControl: 'place',
});

registerRuleCondEditor('hasHouse', {
    group: 'c', order: 2,
    available: hasHouses,
    create: () => ({}),
    paramsHtml: () => '',
    hint: (_cond, ctx) => strings.houses.integration.rulePreviewAny(hasHouseIds(ctx.index).size),
});

registerRuleCondEditor('livedInHistoryHouse', {
    group: 'c', order: 3,
    available: hasHouses,
    create: () => ({}),
    paramsHtml: (cond, ctx) => `<span class="plr-u">${escHtml(strings.houses.integration.ruleYears)}</span>` + yearsFieldsHtml(cond.p.years ?? {}, ctx),
    change: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    input: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    hint: (cond, ctx) => strings.houses.integration.rulePreviewHistory(hasHouseIds(ctx.index, true, cond.p.years).size),
});

registerRuleCondEditor('marriedIntoHouse', {
    group: 'c', order: 4,
    available: hasHouses,
    create: () => ({ house: '', houseName: '' }),
    paramsHtml: (cond, ctx) => {
        const t = strings.lists.rules;
        const I = strings.houses.integration;
        const p = cond.p;
        const house = ruleHouseOf(ctx.index, p.house);
        const gone = !!condMissing(ctx.index, cond);
        const name = house ? houseTitle(house) : p.houseName || p.house;
        // An empty house is "any house", not a missing value.
        return ctlPick(ctx, 'place', t.cond.marriedIntoHouse, p.house ? name : I.ruleAnyHouse, false, '', gone)
            + `<span class="plr-u">${escHtml(I.ruleYears)}</span>`
            + yearsFieldsHtml(p.years ?? {}, ctx);
    },
    change: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    input: (cond, el) => {
        const y = readYears({ p: cond.p.years ?? {} }, el);
        return y ? typedYears(cond.p, y) : null;
    },
    click: (cond, el, ctx) => {
        if (el.dataset.pc !== 'place') return;
        const t = strings.lists.rules;
        const p = cond.p;
        const rows: RulePickRow[] = [
            { id: '', label: strings.houses.integration.ruleAnyHouse, checked: !p.house },
            ...ruleMarriedHouseChoices(ctx.index).map((h, i) => ({
                id: h.id, label: h.name, value: strings.lists.persons(h.persons), checked: h.id === p.house, ...(i === 0 ? { sep: true } : {}),
            })),
        ];
        ctx.menu(el, t.cond.marriedIntoHouse, rows, (id) => {
            const h = rows.find(r => r.id === id);
            if (!h || id === p.house) return;
            ctx.update({ ...cond, p: { ...p, house: id, houseName: id ? h.label : '' } });
        }, { wide: true, search: t.pick.search });
    },
    hint: (cond, ctx) => {
        if (cond.p.house && !ruleHouseOf(ctx.index, cond.p.house)) return '';
        const house = cond.p.house ? ruleHouseOf(ctx.index, cond.p.house) : null;
        const y = cond.p.years;
        return strings.houses.integration.rulePreviewMarried(marriedIntoHouseIds(ctx.index, cond.p).size,
            house ? houseTitle(house) : null, y && (y.from !== undefined || y.to !== undefined) ? yearsText(y) : null);
    },
    firstControl: 'place',
});
